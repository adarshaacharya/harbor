/**
 * Chat results, against made-up chats in the dev shop (removed afterwards), with no AI:
 *   - a stretch where the AI placed an order is sold, credited to the AI, with the order's total;
 *   - a shopping stretch with no order is open within the window, lost once it passes;
 *   - a stretch with no shopping and no order is support;
 *   - a teammate's order of a product the AI showed, a day later, is sold and credited as suggested, and the
 *     teammate's reply is kept as team help;
 *   - an order after the window doesn't count; moved inside it, the lost chat becomes a sale and drops its reason;
 *   - with two stretches, an order counts once, for the later one;
 *   - a stretch the AI didn't reply in gets no row, and writing the same stretch twice adds nothing;
 *   - an accepted refund counts as returned, and a cancelled order turns a sale back into lost;
 *   - the week's numbers count who bought, who didn't and what was sent back.
 * Writes what it saw to chat-results.report.json.
 *
 *   pnpm --filter @harbor/db check:chat-results
 */

import { writeFileSync } from 'node:fs'
import { log } from '@harbor/log'
import type { BuyingIntent, MessageChecks } from '@harbor/shared'
import {
  chatResults,
  contacts,
  conversations,
  eq,
  getDb,
  inArray,
  inShop,
  messages,
  orderItems,
  orders,
  productSearches,
  productVariants,
  recentChatResults,
  recordChatResult as recordOnly,
  returns,
  settleChatResults,
  sql,
} from '../src/index.ts'

const db = getDb()
// The superuser connection sees every shop: pick one with an inbox and a product.
const { rows: shops } = await db.execute<{ id: string }>(sql`
  select i.shop_id as id from inboxes i
  where exists (select 1 from product_variants v where v.shop_id = i.shop_id)
  limit 1`)
const shop = shops[0]
if (!shop) throw new Error('No shop in the dev database')

const HOUR = 3_600_000
const DAY = 24 * HOUR
const results: { check: string; ok: boolean; detail: string }[] = []
const check = (name: string, ok: boolean, detail = '') => {
  results.push({ check: name, ok, detail })
  log.info(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}
const ago = (ms: number) => new Date(Date.now() - ms)

await inShop(shop.id, async () => {
  const [inbox] = await db.execute<{ id: string }>(sql`select id from inboxes limit 1`).then((r) => r.rows)
  const [variant] = await db
    .select({ id: productVariants.id, productId: productVariants.productId })
    .from(productVariants)
    .limit(1)
  if (!inbox || !variant) throw new Error('The dev shop needs an inbox and a product')
  const [contact] = await db.insert(contacts).values({ name: 'Chat results check' }).returning({ id: contacts.id })
  if (!contact) throw new Error('No contact')
  const madeOrders: string[] = []
  const madeChats: string[] = []
  const { rows } = await db.execute<{ next: number }>(sql`select coalesce(max(number), 1000) + 1 as next from orders`)
  let next = rows[0]?.next ?? 1001

  type Line = ['contact' | 'ai' | 'user', number, BuyingIntent?]
  /** A chat with these messages (who, how long ago), its last one setting when it went quiet. */
  const chat = async (lines: Line[]) => {
    const [c] = await db
      .insert(conversations)
      .values({ inboxId: inbox.id, contactId: contact.id })
      .returning({ id: conversations.id })
    if (!c) throw new Error('No chat')
    madeChats.push(c.id)
    await addLines(c.id, lines)
    return c.id
  }
  const addLines = async (conversationId: string, lines: Line[]) => {
    for (const [who, msAgo, buying] of lines) {
      await db.insert(messages).values({
        conversationId,
        direction: who === 'contact' ? 'inbound' : 'outbound',
        senderType: who,
        status: who === 'contact' ? 'received' : 'sent',
        content: `${who} line`,
        checks: buying ? ({ buying, needsReply: 1, handover: 0, memorable: 0, model: 'check' } as MessageChecks) : null,
        createdAt: ago(msAgo),
      })
    }
    const last = Math.min(...lines.map((l) => l[1]))
    await db
      .update(conversations)
      .set({ lastMessageAt: ago(last) })
      .where(eq(conversations.id, conversationId))
  }
  const order = async (conversationId: string, msAgo: number, createdBy: 'ai' | 'user', total = 1000) => {
    const [o] = await db
      .insert(orders)
      .values({
        number: next++,
        contactId: contact.id,
        conversationId,
        currency: 'NPR',
        subtotal: total,
        total,
        createdBy,
        createdAt: ago(msAgo),
      })
      .returning({ id: orders.id })
    if (!o) throw new Error('No order')
    madeOrders.push(o.id)
    return o.id
  }
  /** As the worker does when a chat goes quiet: the stretch written, then settled. */
  const recordChatResult = async (_db: typeof db, conversationId: string) => {
    const saved = await recordOnly(db, conversationId)
    if (saved) await settleChatResults(db, conversationId)
    return saved
  }
  const result = async (conversationId: string) =>
    db.select().from(chatResults).where(eq(chatResults.conversationId, conversationId)).orderBy(chatResults.endedAt)

  const weekBefore = await recentChatResults(db)
  try {
    // Sold by the AI: it placed the order in the chat.
    const sold = await chat([
      ['contact', 5 * DAY + 2 * HOUR, 'interested'],
      ['ai', 5 * DAY + HOUR],
      ['contact', 5 * DAY + 30 * 60_000, 'ready'],
      ['ai', 5 * DAY],
    ])
    const soldOrder = await order(sold, 5 * DAY + 10 * 60_000, 'ai', 2500)
    await recordChatResult(db, sold)
    const [a] = await result(sold)
    check(
      'an order the AI placed makes the stretch sold, credited to the AI',
      a?.result === 'sold' && a.credit === 'ai_order' && a.sales === 2500 && a.shopping && !a.teamHelped,
      JSON.stringify(a),
    )

    // Shopping, no order: open now, lost once the window passed.
    const recent = await chat([
      ['contact', 2 * HOUR, 'ready'],
      ['ai', HOUR],
    ])
    await recordChatResult(db, recent)
    const lost = await chat([
      ['contact', 5 * DAY + HOUR, 'ready'],
      ['ai', 5 * DAY],
    ])
    await recordChatResult(db, lost)
    const [r1] = await result(recent)
    const [l1] = await result(lost)
    check('a shopping stretch with no order stays open within the window', r1?.result === 'open', JSON.stringify(r1))
    check('and is lost once the window passed', l1?.result === 'lost' && l1.settledAt !== null, JSON.stringify(l1))

    // Not shopping, no order: support.
    const support = await chat([
      ['contact', 5 * DAY + HOUR, 'browsing'],
      ['ai', 5 * DAY],
    ])
    await recordChatResult(db, support)
    const [s1] = await result(support)
    check('a stretch with no shopping and no order is support', s1?.result === 'support', JSON.stringify(s1))

    // The AI showed a product; a teammate replied, then placed an order of it a day later.
    const suggested = await chat([
      ['contact', 5 * DAY + 2 * HOUR],
      ['ai', 5 * DAY + HOUR],
      ['user', 5 * DAY],
    ])
    await db.insert(productSearches).values({
      conversationId: suggested,
      query: 'check',
      funnel: { active: 1, matched: 1, fit: 1, shown: 1 },
      shownIds: [variant.productId],
      createdAt: ago(5 * DAY + HOUR),
    })
    const suggestedOrder = await order(suggested, 4 * DAY, 'user')
    await db.insert(orderItems).values({
      orderId: suggestedOrder,
      variantId: variant.id,
      productName: 'Check product',
      variantLabel: 'One',
      unitPrice: 1000,
      quantity: 1,
    })
    await recordChatResult(db, suggested)
    const [g1] = await result(suggested)
    check(
      'buying a product the AI showed is credited as suggested, with the teammate’s help kept',
      g1?.result === 'sold' && g1.credit === 'suggested' && g1.teamHelped && g1.shopping,
      JSON.stringify(g1),
    )

    // An order after the window doesn't count.
    const late = await chat([
      ['contact', 10 * DAY + HOUR, 'ready'],
      ['ai', 10 * DAY],
    ])
    await order(late, 6 * DAY, 'user')
    await recordChatResult(db, late)
    const [t1] = await result(late)
    check('an order after the window doesn’t count', t1?.result === 'lost', JSON.stringify(t1))

    // A lost chat that later turns into a sale drops its reason.
    await db
      .update(chatResults)
      .set({ lostReason: 'price', lostNote: 'Too dear' })
      .where(eq(chatResults.id, t1?.id ?? ''))
    await db
      .update(orders)
      .set({ createdAt: ago(9 * DAY) })
      .where(eq(orders.conversationId, late))
    await settleChatResults(db, late)
    const [t2] = await result(late)
    check(
      'a lost chat that turns into a sale drops its reason',
      t2?.result === 'sold' && t2.lostReason === null && t2.lostNote === null,
      JSON.stringify(t2),
    )

    // Two stretches: the order counts once, for the later one.
    const twice = await chat([
      ['contact', 6 * DAY + HOUR, 'interested'],
      ['ai', 6 * DAY],
    ])
    await recordChatResult(db, twice)
    await addLines(twice, [
      ['contact', 5 * DAY + HOUR, 'ready'],
      ['ai', 5 * DAY],
    ])
    await order(twice, 5 * DAY + 30 * 60_000, 'ai')
    await recordChatResult(db, twice)
    const [w1, w2] = await result(twice)
    check(
      'with two stretches, an order counts once, for the later one',
      w1?.result === 'lost' && w1.orderIds.length === 0 && w2?.result === 'sold' && w2.orderIds.length === 1,
      JSON.stringify([w1, w2]),
    )

    // No AI reply: no row. The same stretch twice: one row.
    const noAi = await chat([
      ['contact', 5 * DAY + HOUR, 'ready'],
      ['user', 5 * DAY],
    ])
    check('a stretch the AI didn’t reply in gets no row', (await recordChatResult(db, noAi)) === null)
    await recordChatResult(db, sold)
    check('writing the same stretch twice adds nothing', (await result(sold)).length === 1)

    // An accepted refund counts as returned; a cancelled order turns the sale back into lost.
    await db.insert(returns).values({
      conversationId: sold,
      contactId: contact.id,
      orderId: soldOrder,
      orderNumber: 0,
      currency: 'NPR',
      items: [],
      amount: 1000,
      reason: 'Too small',
      wants: 'refund',
      fitsRules: true,
      judgment: 'check',
      state: 'accepted',
    })
    await settleChatResults(db)
    const [a2] = await result(sold)
    check('an accepted refund counts as returned', a2?.returned === 1000 && a2.result === 'sold', JSON.stringify(a2))
    const week = await recentChatResults(db)
    check(
      'the week’s numbers count shoppers who bought, didn’t and sent something back',
      week.bought - weekBefore.bought === 4 &&
        week.lost - weekBefore.lost === 2 &&
        week.returned - weekBefore.returned === 1,
      JSON.stringify({ weekBefore, week }),
    )
    await db.update(orders).set({ status: 'cancelled' }).where(eq(orders.id, soldOrder))
    await settleChatResults(db)
    const [a3] = await result(sold)
    check(
      'a cancelled order turns the sale back into lost',
      a3?.result === 'lost' && a3.sales === 0 && a3.credit === null,
      JSON.stringify(a3),
    )
  } finally {
    if (madeChats.length) await db.delete(productSearches).where(inArray(productSearches.conversationId, madeChats))
    if (madeOrders.length) await db.delete(orders).where(inArray(orders.id, madeOrders))
    // Chats, messages, returns and results go with the contact.
    await db.delete(contacts).where(eq(contacts.id, contact.id))
  }
})

const passed = results.filter((r) => r.ok).length
writeFileSync(
  new URL('./chat-results.report.json', import.meta.url),
  `${JSON.stringify({ at: new Date().toISOString(), passed, total: results.length, results }, null, 2)}\n`,
)
log.info(`\n${passed}/${results.length} passed`)
process.exit(passed === results.length ? 0 : 1)
