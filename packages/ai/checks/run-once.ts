import { writeFileSync } from 'node:fs'
import {
  aiActivity,
  and,
  contacts,
  conversations,
  eq,
  getDb,
  inboxes,
  inShop,
  messages,
  notifications,
  sql,
  toolRuns,
} from '@harbor/db'
import { log } from '@harbor/log'
import { RequestContext } from '@mastra/core/request-context'
import { runOnce } from '../src/run-once.ts'
import { addNoteTool, handoverTool } from '../src/tools.ts'

/**
 * The AI's actions run once per run: the real team-note and handover tools, and the run-once wrapper itself, in
 * the dev shop on made-up records (removed afterwards), with no AI. The same run key twice adds one note and one
 * handover; a new message (a new key) or different inputs act again; an action that threw may run again; one that
 * was started and never finished isn't repeated. Writes what it saw to run-once.report.json.
 *
 *   pnpm --filter @harbor/ai check:run-once
 */
const results: { check: string; ok: boolean; detail: string }[] = []
const check = (name: string, ok: boolean, detail = '') => {
  results.push({ check: name, ok, detail })
  log.info(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}
const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(sql`select shop_id as id from ai_settings limit 1`)
const shop = shops[0]
if (!shop) throw new Error('No shop in the dev database')

const startedAt = new Date()

await inShop(shop.id, async () => {
  const [inbox] = await db.select({ id: inboxes.id }).from(inboxes).limit(1)
  const [contact] = await db.insert(contacts).values({ name: 'Run-once check' }).returning({ id: contacts.id })
  if (!inbox || !contact) throw new Error('The dev shop needs an inbox')
  const [chat] = await db
    .insert(conversations)
    .values({ inboxId: inbox.id, contactId: contact.id })
    .returning({ id: conversations.id })
  if (!chat) throw new Error('No chat')
  const runKeys: string[] = []
  const context = (runKey?: string) => {
    const rc = new RequestContext()
    rc.set('conversationId', chat.id)
    rc.set('contactId', contact.id)
    if (runKey) {
      rc.set('runKey', runKey)
      runKeys.push(runKey)
    }
    return { requestContext: rc }
  }
  const notes = async () =>
    (
      await db
        .select({ id: messages.id })
        .from(messages)
        .where(and(eq(messages.conversationId, chat.id), eq(messages.isPrivate, true)))
    ).length
  const handovers = async () =>
    (
      await db
        .select({ id: aiActivity.id })
        .from(aiActivity)
        .where(and(eq(aiActivity.conversationId, chat.id), eq(aiActivity.kind, 'handed_over')))
    ).length
  // biome-ignore lint/suspicious/noExplicitAny: Mastra's tool execute takes its own context type
  const run = (tool: { execute?: (...args: any[]) => Promise<unknown> }, input: unknown, ctx: unknown) =>
    tool.execute?.(input, ctx)

  try {
    const note = { text: 'Bulk enquiry: 40 kurtas for a school' }
    await run(addNoteTool, note, context('reply:m1'))
    await run(addNoteTool, note, context('reply:m1'))
    check('the same run twice adds one team note', (await notes()) === 1, `notes ${await notes()}`)
    await run(addNoteTool, { text: 'They also want 10 shawls' }, context('reply:m1'))
    check('different inputs in the same run are a new note', (await notes()) === 2, `notes ${await notes()}`)
    await run(addNoteTool, note, context('reply:m2'))
    check('a new customer message (new key) acts again', (await notes()) === 3, `notes ${await notes()}`)
    await run(addNoteTool, note, context())
    await run(addNoteTool, note, context())
    check('without a run key (practice, Studio) it runs as before', (await notes()) === 5, `notes ${await notes()}`)

    await run(handoverTool, { reason: 'Wants a person' }, context('goal:g1:2026-11-16T10:00:00.000Z'))
    await run(handoverTool, { reason: 'Wants a person' }, context('goal:g1:2026-11-16T10:00:00.000Z'))
    check('a follow-up woken twice hands over once', (await handovers()) === 1, `handovers ${await handovers()}`)

    let calls = 0
    const flaky = runOnce('check-flaky', async (_: { n: number }) => {
      calls++
      if (calls === 1) throw new Error('database blip')
      return { ok: true, n: calls }
    })
    const first = await flaky({ n: 1 }, context('reply:m3')).catch((e: Error) => e)
    const second = await flaky({ n: 1 }, context('reply:m3'))
    check(
      'an action that threw may run again on the retry',
      first instanceof Error && calls === 2 && (second as { ok: boolean }).ok,
      `calls ${calls}`,
    )

    let started = 0
    const cut = runOnce('check-cut', async (_: { n: number }) => {
      started++
      return { ok: true }
    })
    // As if the server stopped mid-action: claimed, no result saved.
    const claimedKey = 'reply:m4'
    await cut({ n: 1 }, context(claimedKey))
    await db.update(toolRuns).set({ result: null }).where(eq(toolRuns.toolId, 'check-cut'))
    const again = (await cut({ n: 1 }, context(claimedKey))) as { ok: boolean; error?: string }
    check(
      'an action started and never finished is not repeated',
      started === 1 && again.ok === false && Boolean(again.error),
      JSON.stringify(again),
    )
  } finally {
    // Only this check's rows: the tools it ran, since it started.
    await db
      .delete(toolRuns)
      .where(
        and(
          sql`${toolRuns.toolId} in ('add-team-note', 'handover-to-human', 'check-flaky', 'check-cut')`,
          sql`${toolRuns.createdAt} >= ${startedAt}`,
        ),
      )
    await db.delete(notifications).where(eq(notifications.conversationId, chat.id))
    await db.delete(aiActivity).where(eq(aiActivity.conversationId, chat.id))
    await db.delete(conversations).where(eq(conversations.id, chat.id))
    await db.delete(contacts).where(eq(contacts.id, contact.id))
  }
})

const passed = results.filter((r) => r.ok).length
writeFileSync(
  new URL('./run-once.report.json', import.meta.url),
  `${JSON.stringify({ at: new Date().toISOString(), passed, total: results.length, results }, null, 2)}\n`,
)
log.info(`\n${passed}/${results.length} passed`)
process.exit(passed === results.length ? 0 : 1)
