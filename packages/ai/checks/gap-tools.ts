import { writeFileSync } from 'node:fs'
import {
  aiActivity,
  contacts,
  conversations,
  getDb,
  inArray,
  inboxes,
  inShop,
  learnings,
  notifications,
  shopEvents,
  sql,
  toolRuns,
} from '@harbor/db'
import { log } from '@harbor/log'
import { RequestContext } from '@mastra/core/request-context'
import { askOwnerTool } from '../src/goal-tools.ts'
import { handoverTool } from '../src/tools.ts'

/**
 * The AI noting a question it couldn't answer, through the real handover and ask-owner tools, in the dev shop on
 * made-up chats with no messages (so no handover note is written) and no AI; removed afterwards. A handover with
 * `missing` puts the question on the owner's list and another chat's handover counts it again; a handover without
 * it notes nothing; test runs (the playground, evals) note nothing from either tool. Writes gap-tools.report.json.
 *
 *   pnpm --filter @harbor/ai check:gap-tools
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

const run = Date.now().toString().slice(-6)
const startedAt = new Date()
// biome-ignore lint/suspicious/noExplicitAny: Mastra's tool execute takes its own context type
const call = (tool: { execute?: (...args: any[]) => Promise<unknown> }, input: unknown, ctx: unknown) =>
  tool.execute?.(input, ctx)

await inShop(shop.id, async () => {
  const [inbox] = await db.select({ id: inboxes.id }).from(inboxes).limit(1)
  if (!inbox) throw new Error('The dev shop needs an inbox')
  const made: { contact: string; chat: string }[] = []
  for (let i = 0; i < 3; i++) {
    const [contact] = await db
      .insert(contacts)
      .values({ name: `Gap tools check ${i}` })
      .returning({ id: contacts.id })
    if (!contact) throw new Error('No contact')
    const [chat] = await db
      .insert(conversations)
      .values({ inboxId: inbox.id, contactId: contact.id })
      .returning({ id: conversations.id })
    if (!chat) throw new Error('No chat')
    made.push({ contact: contact.id, chat: chat.id })
  }
  const context = (chat: string, test = false) => {
    const rc = new RequestContext()
    rc.set('conversationId', chat)
    rc.set('runKey', `check:${run}:${chat}`)
    if (test) rc.set('test', true)
    return { requestContext: rc }
  }
  const gaps = (word: string) =>
    db
      .select()
      .from(learnings)
      .where(sql`${learnings.kind} = 'gap' and ${learnings.content} ilike ${`%${word}%`}`)
  const [a, b, c] = made.map((m) => m.chat) as [string, string, string]

  try {
    await call(
      handoverTool,
      { reason: 'Asked about gift wrapping', missing: `Do you gift wrap for Weddingtown${run} weddings?` },
      context(a),
    )
    let rows = await gaps(`Weddingtown${run}`)
    check(
      'a handover with the question it couldn’t answer puts it on the owner’s list',
      rows.length === 1 && rows[0]?.status === 'proposed' && rows[0]?.conversationIds.includes(a) === true,
      JSON.stringify(rows.map((r) => [r.status, r.count])),
    )

    await call(
      handoverTool,
      { reason: 'Gift wrap?', missing: `Do you gift wrap for Weddingtown${run} weddings?` },
      context(b),
    )
    rows = await gaps(`Weddingtown${run}`)
    check('another chat asking counts it again', rows.length === 1 && rows[0]?.count === 2, `${rows[0]?.count}`)

    const before = (await db.select({ id: learnings.id }).from(learnings).where(sql`kind = 'gap'`)).length
    await call(handoverTool, { reason: 'Wants a person' }, context(c))
    const after = (await db.select({ id: learnings.id }).from(learnings).where(sql`kind = 'gap'`)).length
    check('a handover without a question notes nothing', before === after, `${before} → ${after}`)

    await call(handoverTool, { reason: 'Test', missing: `Test-only Handtown${run} question?` }, context(c, true))
    await call(
      askOwnerTool,
      { question: 'Can we wrap 20 pieces as gifts?', missing: `Test-only Asktown${run} question?` },
      context(c, true),
    )
    check(
      'test runs note nothing from either tool',
      (await gaps(`Handtown${run}`)).length === 0 && (await gaps(`Asktown${run}`)).length === 0,
    )
  } finally {
    const chats = made.map((m) => m.chat)
    await db.delete(learnings).where(sql`${learnings.kind} = 'gap' and ${learnings.content} ilike ${`%${run}%`}`)
    await db
      .delete(toolRuns)
      .where(sql`${toolRuns.toolId} = 'handover-to-human' and ${toolRuns.createdAt} >= ${startedAt}`)
    await db.delete(notifications).where(inArray(notifications.conversationId, chats))
    await db.delete(aiActivity).where(inArray(aiActivity.conversationId, chats))
    await db.delete(shopEvents).where(inArray(shopEvents.subjectId, chats))
    await db.delete(conversations).where(inArray(conversations.id, chats))
    await db.delete(contacts).where(
      inArray(
        contacts.id,
        made.map((m) => m.contact),
      ),
    )
  }
})

const passed = results.filter((r) => r.ok).length
writeFileSync(
  new URL('./gap-tools.report.json', import.meta.url),
  `${JSON.stringify({ at: new Date().toISOString(), passed, total: results.length, results }, null, 2)}\n`,
)
log.info(`\n${passed}/${results.length} passed`)
process.exit(passed === results.length ? 0 : 1)
