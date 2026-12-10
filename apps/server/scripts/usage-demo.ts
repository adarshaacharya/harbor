import { getDb, inShop, recordAiUsage, sql } from '@harbor/db'

/**
 * Sample AI usage for the browser test of the usage page, dated mid last month: a costly WhatsApp chat (its channel
 * found from the chat when recorded, as in a real reply), a costly routine run, and a task for an agent the owner
 * made. Prints what it used as JSON; `--remove` deletes the sample rows (their usage ids start with "e2e-usage-").
 *
 *   npx tsx --env-file=../../.env scripts/usage-demo.ts [--remove]
 */
const MARK = 'e2e-usage-'
const db = getDb()
const { rows } = await db.execute<{ shop_id: string }>(sql`
  select m.organization_id as shop_id from members m join users u on u.id = m.user_id
  where m.role = 'owner' and u.email <> 'e2e-owner@harbor.test' order by m.created_at limit 1`)
const shopId = rows[0]?.shop_id
if (!shopId) throw new Error('The dev database needs a shop with an owner')

await inShop(shopId, async () => {
  await db.execute(sql`delete from ai_usage where usage_id like ${`${MARK}%`}`)
  if (process.argv.includes('--remove')) return

  const chat = (
    await db.execute<{ id: string; channel: string }>(sql`
      select c.id, i.channel from conversations c join inboxes i on i.id = c.inbox_id
      order by (i.channel = 'whatsapp') desc, c.last_message_at desc nulls last limit 1`)
  ).rows[0]
  const run = (
    await db.execute<{ id: string; routine_id: string; ai_trace_id: string }>(sql`
      select id, routine_id, ai_trace_id from routine_runs where ai_trace_id is not null
      order by started_at desc limit 1`)
  ).rows[0]
  const agent = (await db.execute<{ key: string }>(sql`select key from agents where not built_in limit 1`)).rows[0]
  if (!chat || !run) throw new Error('The dev shop needs a chat and a routine run')

  const at = new Date()
  at.setUTCDate(1)
  at.setUTCMonth(at.getUTCMonth() - 1)
  at.setUTCDate(15)
  at.setUTCHours(6, 0, 0, 0)
  const base = { shopId, provider: 'openrouter', model: 'e2e/demo-writer', createdAt: at }
  await recordAiUsage(db, [
    {
      ...base,
      usageId: `${MARK}chat`,
      source: 'chat',
      agent: 'sales-agent',
      conversationId: chat.id,
      inputTokens: 120_000,
      cachedTokens: 60_000,
      outputTokens: 8_000,
      costUsd: 3.21,
    },
    {
      ...base,
      usageId: `${MARK}run`,
      source: 'routine',
      agent: 'routine-agent',
      routineId: run.routine_id,
      traceId: run.ai_trace_id,
      inputTokens: 90_000,
      outputTokens: 4_000,
      costUsd: 2.4,
    },
    ...(agent
      ? [
          {
            ...base,
            usageId: `${MARK}agent`,
            source: 'assistant' as const,
            agent: `agent.${agent.key}`,
            model: 'e2e/demo-fast',
            inputTokens: 40_000,
            outputTokens: 2_000,
            costUsd: 1.1,
          },
        ]
      : []),
  ])
  const saved = await db.execute<{ channel: string | null }>(
    sql`select channel from ai_usage where usage_id = ${`${MARK}chat`}`,
  )
  console.log(
    `USAGE_DEMO=${JSON.stringify({ conversationId: chat.id, channel: saved.rows[0]?.channel, runId: run.id, routineId: run.routine_id, agent: agent?.key ?? null })}`,
  )
})
process.exit(0)
