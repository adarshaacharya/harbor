/**
 * For the browser test of saved reports, on the dev shop only: an Assistant chat whose answer copied orders into the
 * sandbox, ran a script and shared a CSV, written straight to memory with no model (`seed`); or that chat and the
 * reports saved from it removed again (`clean <chatId>`). `fire <chatId>` runs its report's schedule once, as the
 * timer would, and prints how the run went.
 *
 *   npx tsx --env-file=../../.env scripts/e2e-saved-report.ts seed
 */
import {
  assistantChatMessages,
  forgetAssistantChat,
  runRoutine,
  seedAssistantChat,
  setReportSchedule,
} from '@harbor/ai'
import { eq, getDb, inShop, reports, runAnalystQuery, sql } from '@harbor/db'
import { saveUpload } from '@harbor/storage'

const CHAT = '00000000-0000-4000-8000-0000000e2e5a'
const SQL = 'select status, count(*)::int as orders from orders group by status order by status'
const SCRIPT = [
  "cat > report.py <<'EOF'",
  'import json, pandas as pd',
  "df = pd.read_csv('data/orders.csv')",
  "df.to_csv('out/orders-by-status.csv', index=False)",
  "print(json.dumps({'orders': int(df['orders'].sum())}))",
  'EOF',
].join('\n')

const [action, arg] = process.argv.slice(2)
const db = getDb()
const { rows } = await db.execute<{ shop_id: string; user_id: string }>(sql`
  select m.organization_id as shop_id, u.id as user_id from members m join users u on u.id = m.user_id
  where u.email = 'e2e-owner@harbor.test' limit 1`)
const owner = rows[0]
if (!owner) throw new Error('Run the browser test setup first')
const who = { userId: owner.user_id, agentKey: 'assistant', chat: arg ?? CHAT }

await inShop(owner.shop_id, async () => {
  if (action === 'seed') {
    await forgetAssistantChat(who).catch(() => undefined)
    const { rows: counts } = await runAnalystQuery(db, SQL)
    const total = counts.reduce((sum, r) => sum + Number(r.orders), 0)
    const csv = ['status,orders', ...counts.map((r) => `${r.status},${r.orders}`)].join('\n')
    const url = await saveUpload(new TextEncoder().encode(csv), 'text/csv')
    const at = Date.now() - 60_000
    const tool = (toolCallId: string, toolName: string, args: object, result: unknown) => ({
      type: 'tool-invocation' as const,
      toolInvocation: { state: 'result' as const, toolCallId, toolName, args, result },
    })
    await seedAssistantChat(who, 'Orders by status', [
      {
        id: 'e2e-report-u1',
        role: 'user',
        createdAt: new Date(at),
        content: { format: 2, parts: [{ type: 'text', text: 'Orders by status as a spreadsheet' }] },
      },
      {
        id: 'e2e-report-a1',
        role: 'assistant',
        createdAt: new Date(at + 1000),
        content: {
          format: 2,
          parts: [
            tool(
              'e2e-copy',
              'copyToSandbox',
              { sql: SQL, file: 'orders.csv' },
              {
                ok: true,
                path: 'data/orders.csv',
                rows: counts.length,
                truncated: false,
              },
            ),
            tool('e2e-write', 'mastra_workspace_execute_command', { command: SCRIPT }, '(no output)'),
            tool('e2e-look', 'mastra_workspace_execute_command', { command: 'head data/orders.csv' }, 'status,orders'),
            tool(
              'e2e-run',
              'mastra_workspace_execute_command',
              { command: 'python3 report.py' },
              `{"orders": ${total}}`,
            ),
            tool(
              'e2e-share',
              'shareSandboxFile',
              { path: 'out/orders-by-status.csv' },
              { ok: true, url, name: 'orders-by-status.csv', image: false },
            ),
            { type: 'text', text: `Here are your orders by status: ${total} in all.` },
          ],
        },
      },
    ] as never)
    const stored = await assistantChatMessages(who)
    console.log(JSON.stringify({ chatId: who.chat, messages: stored.length }))
  } else if (action === 'fire') {
    const [report] = await db.select().from(reports).where(eq(reports.sourceChatId, who.chat))
    if (!report?.routineId) throw new Error('No scheduled report from that chat')
    const result = await runRoutine({ routineId: report.routineId, source: 'schedule', key: `e2e-${Date.now()}` })
    const run = result?.run
    console.log(
      JSON.stringify({ status: run?.status, report: run?.report, notify: result?.notify, files: result?.files }),
    )
  } else if (action === 'clean') {
    // Their schedules (routines and timers) go first.
    for (const r of await db.select().from(reports).where(eq(reports.sourceChatId, who.chat)))
      await setReportSchedule(r.id, null)
    await db.delete(reports).where(eq(reports.sourceChatId, who.chat))
    await forgetAssistantChat(who)
    console.log('{}')
  } else throw new Error('Use: seed | fire <chatId> | clean <chatId>')
})
process.exit(0)
