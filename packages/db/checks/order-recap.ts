/**
 * The customer's yes is kept on the order with what they were saying yes to: the shop's message just before it
 * (usually the order recap). Uses a made-up chat in the dev shop, removed afterwards, and no AI: an order the AI
 * places right after a recap, a teammate's private note in between (never the proof), the customer confirming the
 * delivery details later, a teammate's own order (no quote), and a chat where the shop said nothing first. Writes
 * order-recap.report.json.
 *
 *   pnpm --filter @harbor/db check:order-recap
 */

import { writeFileSync } from 'node:fs'
import { log } from '@harbor/log'
import {
  asc,
  contacts,
  conversations,
  customerSaid,
  eq,
  getDb,
  gt,
  inboxes,
  inShop,
  markCustomerConfirmed,
  messages,
  orderEvents,
  orders,
  placeOrder,
  productVariants,
  sql,
} from '../src/index.ts'

const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(sql`select shop_id as id from ai_settings limit 1`)
const shop = shops[0]
if (!shop) throw new Error('No shop in the dev database')

const results: { check: string; ok: boolean; detail: string }[] = []
const check = (name: string, ok: boolean, detail = '') => {
  results.push({ check: name, ok, detail })
  log.info(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}

const RECAP =
  '1× Recap check kurta (Red, M)\nTotal: Rs 1,500, cash on delivery\nTo: Lakeside, Pokhara\nShall I place it?'

await inShop(shop.id, async () => {
  const [inbox] = await db.select({ id: inboxes.id }).from(inboxes).limit(1)
  const [variant] = await db
    .select({ id: productVariants.id })
    .from(productVariants)
    .where(gt(productVariants.stock, 0))
  if (!inbox || !variant) throw new Error('The dev shop needs an inbox and a product in stock')
  const [contact] = await db.insert(contacts).values({ name: 'Recap check' }).returning({ id: contacts.id })
  if (!contact) throw new Error('No contact')
  const made: string[] = []
  try {
    const chat = async () => {
      const [c] = await db
        .insert(conversations)
        .values({ inboxId: inbox.id, contactId: contact.id })
        .returning({ id: conversations.id })
      if (!c) throw new Error('No chat')
      return c.id
    }
    let at = Date.now() - 60_000
    const say = (conversationId: string, from: 'ai' | 'contact' | 'user', content: string, isPrivate = false) => {
      at += 1000
      return db.insert(messages).values({
        conversationId,
        direction: from === 'contact' ? 'inbound' : 'outbound',
        senderType: from,
        content,
        isPrivate,
        status: from === 'contact' ? 'received' : 'sent',
        createdAt: new Date(at),
      })
    }
    const events = async (orderId: string) =>
      db
        .select({ kind: orderEvents.kind, quote: orderEvents.quote, asked: orderEvents.asked })
        .from(orderEvents)
        .where(eq(orderEvents.orderId, orderId))
        .orderBy(asc(orderEvents.createdAt))

    const conversationId = await chat()
    await say(conversationId, 'contact', 'I want the red kurta in M')
    await say(conversationId, 'ai', RECAP)
    await say(conversationId, 'user', 'Check stock first', true)
    await say(conversationId, 'contact', 'yes please')
    const placed = await placeOrder(db, {
      contactId: contact.id,
      conversationId,
      createdBy: 'ai',
      items: [{ variantId: variant.id, quantity: 1 }],
    })
    made.push(placed.id)
    const [first] = await events(placed.id)
    check(
      'the AI’s order keeps the yes and the recap it answered, not the private note',
      first?.kind === 'placed' && first.quote === 'yes please' && first.asked === RECAP,
      JSON.stringify(first),
    )

    await say(conversationId, 'ai', 'Is Lakeside, Pokhara and 9801234567 right for delivery?')
    await say(conversationId, 'contact', 'haan sahi ho')
    const said = await customerSaid(db, conversationId)
    if (said) await markCustomerConfirmed(db, placed.id, said)
    const confirmed = (await events(placed.id)).find((e) => e.kind === 'customer_confirmed')
    check(
      'confirming the delivery details keeps that question with their answer',
      confirmed?.quote === 'haan sahi ho' &&
        confirmed.asked === 'Is Lakeside, Pokhara and 9801234567 right for delivery?',
      JSON.stringify(confirmed),
    )

    const staffChat = await chat()
    await say(staffChat, 'ai', RECAP)
    await say(staffChat, 'contact', 'ok')
    const byStaff = await placeOrder(db, {
      contactId: contact.id,
      conversationId: staffChat,
      createdBy: 'user',
      items: [{ variantId: variant.id, quantity: 1 }],
    })
    made.push(byStaff.id)
    const [staffEvent] = await events(byStaff.id)
    check(
      'a teammate’s own order keeps no quote',
      staffEvent?.quote === null && staffEvent.asked === null,
      JSON.stringify(staffEvent),
    )

    const quiet = await chat()
    await say(quiet, 'contact', '2 red kurta M, Lakeside Pokhara, COD')
    const said2 = await customerSaid(db, quiet)
    check(
      'the customer wrote first: their words, nothing asked',
      said2?.quote === '2 red kurta M, Lakeside Pokhara, COD' && said2.asked === null,
      JSON.stringify(said2),
    )
  } finally {
    for (const id of made) await db.delete(orders).where(eq(orders.id, id))
    await db.delete(contacts).where(eq(contacts.id, contact.id))
  }
})

const passed = results.filter((r) => r.ok).length
writeFileSync(
  new URL('./order-recap.report.json', import.meta.url),
  `${JSON.stringify({ at: new Date().toISOString(), passed, total: results.length, results }, null, 2)}\n`,
)
log.info(`\n${passed}/${results.length} passed`)
process.exit(passed === results.length ? 0 : 1)
