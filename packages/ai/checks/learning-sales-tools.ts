import { writeFileSync } from 'node:fs'
import {
  chatResults,
  contacts,
  conversations,
  eq,
  getDb,
  inArray,
  inShop,
  messages,
  orders,
  returns,
  sql,
} from '@harbor/db'
import { log } from '@harbor/log'
import { learningTools } from '../src/routines/learning-tools.ts'

/**
 * The weekly learning round's sales tools, with no AI (made-up chats in the dev shop, removed afterwards):
 *   - lost-sales counts every reason, and gives the chats only for reasons the AI can fix, with their words;
 *   - a price or stock loss is counted but its chat isn't handed over (the owner's call, not a skill);
 *   - returns-after-chats gives a return from a sale after an AI chat, with the customer's reason and the chat;
 *   - a declined return isn't one.
 * Writes learning-sales-tools.report.json.
 *
 *   pnpm --filter @harbor/ai check:learning-sales-tools
 */
const results: { check: string; ok: boolean; detail: string }[] = []
const check = (name: string, ok: boolean, detail = '') => {
  results.push({ check: name, ok, detail })
  log.info(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}
// biome-ignore lint/suspicious/noExplicitAny: Mastra's tool execute takes its own context type
const call = (tool: { execute?: (...args: any[]) => Promise<unknown> }, input: unknown) => tool.execute?.(input, {})

const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(sql`select shop_id as id from inboxes limit 1`)
const shop = shops[0]
if (!shop) throw new Error('No shop with an inbox in the dev database')
const HOUR = 3_600_000

await inShop(shop.id, async () => {
  const [inbox] = await db.execute<{ id: string }>(sql`select id from inboxes limit 1`).then((r) => r.rows)
  if (!inbox) throw new Error('No inbox')
  const [contact] = await db.insert(contacts).values({ name: 'Learning sales check' }).returning({ id: contacts.id })
  if (!contact) throw new Error('No contact')
  const made: string[] = []
  const madeOrders: string[] = []
  const at = new Date(Date.now() - 2 * 24 * HOUR)
  /** A chat with one customer line and one AI line, and its result. */
  const chat = async (said: string, result: Partial<typeof chatResults.$inferInsert>) => {
    const [c] = await db
      .insert(conversations)
      .values({ inboxId: inbox.id, contactId: contact.id, lastMessageAt: at })
      .returning({ id: conversations.id })
    if (!c) throw new Error('No chat')
    made.push(c.id)
    await db.insert(messages).values([
      {
        conversationId: c.id,
        direction: 'inbound',
        senderType: 'contact',
        status: 'received',
        content: said,
        createdAt: new Date(at.getTime() - 60_000),
      },
      {
        conversationId: c.id,
        direction: 'outbound',
        senderType: 'ai',
        status: 'sent',
        content: 'AI line',
        createdAt: at,
      },
    ])
    await db.insert(chatResults).values({
      conversationId: c.id,
      startedAt: new Date(at.getTime() - 60_000),
      endedAt: at,
      shopping: true,
      settledAt: at,
      result: 'lost',
      ...result,
    })
    return c.id
  }
  const { rows } = await db.execute<{ next: number }>(sql`select coalesce(max(number), 1000) + 1 as next from orders`)
  let next = rows[0]?.next ?? 1001
  /** A sale after an AI chat, with a return of `state`. */
  const returned = async (said: string, reason: string, state: 'accepted' | 'declined') => {
    const [o] = await db
      .insert(orders)
      .values({ number: next++, contactId: contact.id, currency: 'NPR', subtotal: 2600, total: 2600, createdBy: 'ai' })
      .returning({ id: orders.id })
    if (!o) throw new Error('No order')
    madeOrders.push(o.id)
    const id = await chat(said, { result: 'sold', orderIds: [o.id], sales: 2600 })
    await db.update(orders).set({ conversationId: id }).where(eq(orders.id, o.id))
    await db.insert(returns).values({
      conversationId: id,
      contactId: contact.id,
      orderId: o.id,
      orderNumber: 0,
      currency: 'NPR',
      items: [],
      amount: 2600,
      reason,
      wants: 'refund',
      fitsRules: true,
      judgment: 'check',
      state,
    })
    return id
  }

  try {
    const mistake = await chat('Which size for 5 ft 8?', { lostReason: 'ai_mistake', lostNote: 'Never said a size' })
    const missing = await chat('Do you have linen kurtas?', { lostReason: 'not_found', lostNote: 'Looked for linen' })
    const price = await chat('Too expensive', { lostReason: 'price' })
    const sentBack = await returned('Is the XL loose?', 'The AI said XL runs small, it was huge', 'accepted')
    const declined = await returned('Is it cotton?', 'Changed my mind', 'declined')

    const lost = (await call(learningTools.lostSales, { days: 7 })) as {
      byReason: { reason: string; chats: number }[]
      chats: { conversation_id: string; reason: string; note: string | null; chat: string }[]
    }
    const count = (r: string) => lost.byReason.find((b) => b.reason === r)?.chats ?? 0
    check(
      'lost-sales counts every reason',
      count('ai_mistake') >= 1 && count('not_found') >= 1 && count('price') >= 1,
      JSON.stringify(lost.byReason),
    )
    const mine = lost.chats.filter((c) => made.includes(c.conversation_id))
    check(
      'it gives the chats the AI can fix, with their words and note',
      mine.some((c) => c.conversation_id === mistake && c.chat.includes('5 ft 8') && c.note === 'Never said a size') &&
        mine.some((c) => c.conversation_id === missing),
      JSON.stringify(mine),
    )
    check('a price loss is counted, but its chat isn’t handed over', !mine.some((c) => c.conversation_id === price))

    const back = (await call(learningTools.returnsAfterChats, { days: 7 })) as {
      conversation_id: string
      reason: string
      chat: string
    }[]
    const ours = back.filter((b) => made.includes(b.conversation_id))
    check(
      'returns-after-chats gives the return, its reason and the chat before the sale',
      ours.some(
        (b) => b.conversation_id === sentBack && b.reason.includes('runs small') && b.chat.includes('XL loose'),
      ),
      JSON.stringify(ours),
    )
    check('a declined return isn’t one', !ours.some((b) => b.conversation_id === declined))
  } finally {
    if (madeOrders.length) {
      await db.delete(returns).where(inArray(returns.orderId, madeOrders))
      await db.delete(orders).where(inArray(orders.id, madeOrders))
    }
    // Chats, messages and results go with the contact.
    await db.delete(contacts).where(eq(contacts.id, contact.id))
  }
})

const passed = results.filter((r) => r.ok).length
writeFileSync(
  new URL('./learning-sales-tools.report.json', import.meta.url),
  `${JSON.stringify({ at: new Date().toISOString(), passed, total: results.length, results }, null, 2)}\n`,
)
log.info(`\n${passed}/${results.length} passed`)
process.exit(passed === results.length ? 0 : 1)
