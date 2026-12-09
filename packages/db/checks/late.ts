/**
 * Parcels past the shop's usual delivery time are marked late once, against made-up orders in the dev shop (removed
 * afterwards), with no courier and no AI: the usual time comes from the shop's own deliveries to that town; a parcel
 * past it is marked late with why, and starts the event a routine follows up on; one still within it, one sent long
 * ago, and one the courier already couldn't deliver are left alone; checking again adds nothing; and a town with too
 * few deliveries falls back to the shop's usual time. Writes what it saw to late.report.json.
 *
 *   pnpm --filter @harbor/db check:late
 */

import { writeFileSync } from 'node:fs'
import { log } from '@harbor/log'
import {
  and,
  contacts,
  eq,
  findLateDeliveries,
  getDb,
  inArray,
  inShop,
  orderEvents,
  orders,
  shopEvents,
  sql,
} from '../src/index.ts'

const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(sql`select shop_id as id from ai_settings limit 1`)
const shop = shops[0]
if (!shop) throw new Error('No shop in the dev database')

const DAY = 86_400_000
const results: { check: string; ok: boolean; detail: string }[] = []
const check = (name: string, ok: boolean, detail = '') => {
  results.push({ check: name, ok, detail })
  log.info(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}
const ago = (days: number) => new Date(Date.now() - days * DAY)

await inShop(shop.id, async () => {
  const made: string[] = []
  const [contact] = await db.insert(contacts).values({ name: 'Late check' }).returning({ id: contacts.id })
  if (!contact) throw new Error('No contact')
  const { rows } = await db.execute<{ next: number }>(sql`select coalesce(max(number), 1000) + 1 as next from orders`)
  let next = rows[0]?.next ?? 1001
  const order = async (values: Partial<typeof orders.$inferInsert>) => {
    const [o] = await db
      .insert(orders)
      .values({
        number: next++,
        contactId: contact.id,
        currency: 'NPR',
        subtotal: 1000,
        total: 1000,
        createdBy: 'ai',
        status: 'fulfilled',
        courierPlug: 'pathao',
        city: 'Latepur',
        ...values,
      })
      .returning({ id: orders.id, number: orders.number })
    if (!o) throw new Error('No order')
    made.push(o.id)
    return o
  }
  const lateNote = async (o: { id: string }) =>
    (
      await db
        .select({ detail: orderEvents.detail })
        .from(orderEvents)
        .where(and(eq(orderEvents.orderId, o.id), eq(orderEvents.kind, 'late')))
    ).map((e) => e.detail)

  try {
    // Latepur's history: 25 parcels, each arriving within 2 days.
    for (let i = 0; i < 25; i++) {
      await order({ fulfilledAt: ago(60 - i), deliveredAt: new Date(ago(60 - i).getTime() + (1 + (i % 4) / 4) * DAY) })
    }
    const past = await order({ fulfilledAt: ago(4.2) })
    const within = await order({ fulfilledAt: ago(1.5) })
    const old = await order({ fulfilledAt: ago(40) })
    const missed = await order({ fulfilledAt: ago(5), courierStage: 'attempt_failed' })
    const elsewhere = await order({ city: 'Nowherepur', fulfilledAt: ago(25) })

    const first = await findLateDeliveries(db, new Date(), made)
    const pastNotes = await lateNote(past)
    check(
      'a parcel past its town’s usual time is marked late, with why',
      pastNotes.length === 1 && pastNotes[0] === 'sent 4 days ago; parcels to Latepur usually arrive within 2 days',
      JSON.stringify({ first, pastNotes }),
    )
    const [event] = await db
      .select({ id: shopEvents.id })
      .from(shopEvents)
      .where(and(eq(shopEvents.subjectId, past.id), eq(shopEvents.type, 'order.late')))
    check('and starts the event a routine follows up on', Boolean(event))
    check('one still within the usual time is left alone', (await lateNote(within)).length === 0)
    check('one sent long ago is left alone', (await lateNote(old)).length === 0)
    check('one the courier couldn’t deliver has its own event instead', (await lateNote(missed)).length === 0)
    const elsewhereNotes = await lateNote(elsewhere)
    check(
      'a town with too few deliveries goes by the shop’s usual time',
      elsewhereNotes.length === 1 && !elsewhereNotes[0]?.includes(' to '),
      JSON.stringify(elsewhereNotes),
    )

    await findLateDeliveries(db, new Date(), made)
    check('checking again adds nothing', (await lateNote(past)).length === 1)
  } finally {
    if (made.length) {
      await db.delete(shopEvents).where(inArray(shopEvents.subjectId, made))
      await db.delete(orders).where(inArray(orders.id, made))
    }
    await db.delete(contacts).where(eq(contacts.id, contact.id))
  }
})

const passed = results.filter((r) => r.ok).length
writeFileSync(
  new URL('./late.report.json', import.meta.url),
  `${JSON.stringify({ at: new Date().toISOString(), passed, total: results.length, results }, null, 2)}\n`,
)
log.info(`\n${passed}/${results.length} passed`)
process.exit(passed === results.length ? 0 : 1)
