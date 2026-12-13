import { writeFileSync } from 'node:fs'
import { contacts, conversations, eq, getDb, inShop, messages, orders, sql } from '@harbor/db'
import { log } from '@harbor/log'
import { recordAndSettleChat, resultFeedback } from '../src/chat-results.ts'
import { getMastra } from '../src/index.ts'

/**
 * Chat results reach Mastra as feedback on the AI's trace, with no AI call (a made-up chat in the dev shop whose AI
 * reply borrows a trace Mastra still has; the chat, order and feedback are removed afterwards):
 *   - a sale's worth is what was kept: 1 with nothing back, a share with part returned, 0 when lost; open and support
 *     get none;
 *   - a chat that goes quiet with an AI order is marked sold on the trace of its last AI reply.
 * Writes chat-result-feedback.report.json.
 *
 *   pnpm --filter @harbor/ai check:chat-result-feedback
 */
const results: { check: string; ok: boolean; detail: string }[] = []
const check = (name: string, ok: boolean, detail = '') => {
  results.push({ check: name, ok, detail })
  log.info(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}

const base = {
  id: 'x',
  conversationId: 'x',
  startedAt: new Date(),
  endedAt: new Date(),
  credit: 'ai_order' as const,
}
check(
  'a sale with nothing back is worth 1',
  resultFeedback({ ...base, result: 'sold', sales: 2000, returned: 0 })?.value === 1,
)
check(
  'a sale with half back is worth 0.5',
  resultFeedback({ ...base, result: 'sold', sales: 2000, returned: 1000 })?.value === 0.5,
)
check('a lost chat is worth 0', resultFeedback({ ...base, result: 'lost', sales: 0, returned: 0 })?.value === 0)
check(
  'open and support chats get no feedback',
  resultFeedback({ ...base, result: 'open', sales: 0, returned: 0 }) === null &&
    resultFeedback({ ...base, result: 'support', sales: 0, returned: 0 }) === null,
)

const db = getDb()
const { rows: traces } = await db.execute<{ traceId: string }>(
  sql`select "traceId" from mastra.mastra_span_events order by "endedAt" desc nulls last limit 1`,
)
const traceId = traces[0]?.traceId
const { rows: shops } = await db.execute<{ id: string }>(sql`select shop_id as id from inboxes limit 1`)
const shop = shops[0]
if (!traceId || !shop) throw new Error('Needs a shop with an inbox and a Mastra trace in the dev database')
const feedbackRows = () =>
  db.execute<{ value: number; comment: string; source: string }>(sql`
    select "valueNumber" as value, comment, "feedbackSource" as source from mastra.mastra_feedback_events
    where "traceId" = ${traceId} and "feedbackType" = 'chat-result'`)

// Mastra's tables are read outside the shop: its schema isn't open to the shop's role.
const before = (await feedbackRows()).rows.length
await inShop(shop.id, async () => {
  const [inbox] = await db.execute<{ id: string }>(sql`select id from inboxes limit 1`).then((r) => r.rows)
  if (!inbox) throw new Error('No inbox')
  const [contact] = await db
    .insert(contacts)
    .values({ name: 'Chat result feedback check' })
    .returning({ id: contacts.id })
  if (!contact) throw new Error('No contact')
  let orderId: string | undefined
  try {
    const now = Date.now()
    const at = (minutesAgo: number) => new Date(now - minutesAgo * 60_000)
    const [c] = await db
      .insert(conversations)
      .values({ inboxId: inbox.id, contactId: contact.id, lastMessageAt: at(10) })
      .returning({ id: conversations.id })
    if (!c) throw new Error('No chat')
    await db.insert(messages).values([
      { conversationId: c.id, direction: 'inbound', senderType: 'contact', status: 'received', createdAt: at(30) },
      {
        conversationId: c.id,
        direction: 'outbound',
        senderType: 'ai',
        status: 'sent',
        content: 'Order placed',
        aiTraceId: traceId,
        createdAt: at(10),
      },
    ])
    const { rows } = await db.execute<{ next: number }>(sql`select coalesce(max(number), 1000) + 1 as next from orders`)
    const [o] = await db
      .insert(orders)
      .values({
        number: rows[0]?.next ?? 1001,
        contactId: contact.id,
        conversationId: c.id,
        currency: 'NPR',
        subtotal: 1500,
        total: 1500,
        createdBy: 'ai',
        createdAt: at(20),
      })
      .returning({ id: orders.id })
    orderId = o?.id
    await recordAndSettleChat(db, c.id)
    await getMastra().observability.flush?.()
    // The storage exporter writes after flush resolves; give it a moment.
    await new Promise((r) => setTimeout(r, 3000))
  } finally {
    if (orderId) await db.delete(orders).where(eq(orders.id, orderId))
    await db.delete(contacts).where(eq(contacts.id, contact.id))
  }
})

const after = (await feedbackRows()).rows
const mine = after.find((f) => f.comment?.startsWith('Sold 1500'))
check(
  'a sale is marked on the last AI reply’s trace, as the app’s own feedback',
  after.length === before + 1 && mine?.value === 1 && mine.source === 'system',
  JSON.stringify(after),
)
await db.execute(sql`delete from mastra.mastra_feedback_events
  where "traceId" = ${traceId} and "feedbackType" = 'chat-result' and comment like 'Sold 1500%'`)

const passed = results.filter((r) => r.ok).length
writeFileSync(
  new URL('./chat-result-feedback.report.json', import.meta.url),
  `${JSON.stringify({ at: new Date().toISOString(), passed, total: results.length, results }, null, 2)}\n`,
)
log.info(`\n${passed}/${results.length} passed`)
process.exit(passed === results.length ? 0 : 1)
