/**
 * What a courier says about a parcel that's out reaches the shop once each time, against a made-up courier and order
 * in the dev shop (removed afterwards), with no real courier and no AI: each courier's words for out for delivery, a
 * missed delivery, a return and a delivery read right; going out for delivery is recorded once (the event a
 * delivery-day note follows); a failed attempt is recorded on the order and starts the shop event a routine follows
 * up on; the courier repeating it adds nothing; a second attempt after it moved again is recorded again; and the
 * parcel then arriving marks it delivered with its own event. Writes what it saw to tracking.report.json.
 *
 *   pnpm --filter @harbor/couriers check:tracking
 */

import { writeFileSync } from 'node:fs'
import { contacts, eq, getDb, inArray, inShop, orderEvents, orders, shopEvents, sql } from '@harbor/db'
import { log } from '@harbor/log'
import type { CourierStage } from '@harbor/shared'
import { type CourierPlug, ncmStage, pathaoStage, redxStage, shiprocketStage, steadfastStage } from '../src/index.ts'
import { trackDeliveries } from '../src/service.ts'

const results: { check: string; ok: boolean; detail: string }[] = []
const check = (name: string, ok: boolean, detail = '') => {
  results.push({ check: name, ok, detail })
  log.info(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}

// Each courier's own words (see the plan doc's Courier plugs tab for sources).
const words: [string, (s: string) => CourierStage, string, CourierStage][] = [
  ['Pathao', pathaoStage, 'Delivery_Failed', 'attempt_failed'],
  ['Pathao', pathaoStage, 'On_Hold', 'attempt_failed'],
  ['Pathao', pathaoStage, 'Return', 'returned'],
  ['Pathao', pathaoStage, 'Delivered', 'delivered'],
  ['Pathao', pathaoStage, 'order.assigned-for-delivery', 'out_for_delivery'],
  ['Pathao', pathaoStage, 'Delivery Failed', 'attempt_failed'],
  ['Pathao', pathaoStage, 'In Transit', 'moving'],
  ['NCM', ncmStage, 'Sent for Delivery', 'out_for_delivery'],
  ['NCM', ncmStage, 'Delivered', 'delivered'],
  ['NCM', ncmStage, 'RTV Delivered', 'returned'],
  ['NCM', ncmStage, 'Returned to Warehouse', 'attempt_failed'],
  ['NCM', ncmStage, 'Sent to Vendor', 'returned'],
  ['NCM', ncmStage, 'Dispatched to RETURN ( TINKUNE)', 'returned'],
  ['NCM', ncmStage, 'Sent for Pickup', 'booked'],
  // A finished return reads plain "Delivered" on an order NCM marks as a return to the shop.
  ['NCM', (s) => ncmStage(s, true), 'Delivered', 'returned'],
  ['RedX', redxStage, 'delivery-in-progress', 'out_for_delivery'],
  ['Steadfast', steadfastStage, 'hold', 'attempt_failed'],
  ['Steadfast', steadfastStage, 'cancelled', 'returned'],
  ['RedX', redxStage, 'agent-hold', 'attempt_failed'],
  ['RedX', redxStage, 'agent-returning', 'returned'],
  ['Shiprocket', shiprocketStage, 'UNDELIVERED', 'attempt_failed'],
  ['Shiprocket', shiprocketStage, 'ISSUE_RELATED_TO_THE_RECIPIENT', 'attempt_failed'],
  ['Shiprocket', shiprocketStage, 'RTO Delivered', 'returned'],
  ['Shiprocket', shiprocketStage, 'REACHED_BACK_AT_SELLER_CITY', 'returned'],
  ['Shiprocket', shiprocketStage, 'Delivered', 'delivered'],
  ['Shiprocket', shiprocketStage, 'Out For Delivery', 'out_for_delivery'],
  ['Shiprocket', shiprocketStage, 'RTO_OFD', 'returned'],
]
// Pathao's own word for a parcel with the rider.
const OUT = 'Assigned_for_Delivery'
const wrong = words.filter(([, stage, status, want]) => stage(status) !== want)
check(
  'each courier’s words for out for delivery, a missed delivery, a return and a delivery read right',
  wrong.length === 0,
  wrong.map(([c, stage, s, want]) => `${c} "${s}" → ${stage(s)}, want ${want}`).join('; '),
)

const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(sql`select shop_id as id from ai_settings limit 1`)
const shop = shops[0]
if (!shop) throw new Error('No shop in the dev database')

// A made-up Pathao: says whatever the check sets next.
let says = 'In_Transit'
const plug: CourierPlug = {
  id: 'pathao',
  book: () => Promise.reject(new Error('not for booking')),
  track: async () => ({ status: says, stage: pathaoStage(says) }),
}
const HOUR = 3_600_000
let clock = Date.now()
const track = (status: string) => {
  says = status
  clock += 4 * HOUR
  return trackDeliveries(db, new Date(clock), async () => plug)
}

await inShop(shop.id, async () => {
  const [contact] = await db.insert(contacts).values({ name: 'Attempt check' }).returning({ id: contacts.id })
  if (!contact) throw new Error('No contact')
  const { rows } = await db.execute<{ next: number }>(sql`select coalesce(max(number), 1000) + 1 as next from orders`)
  const [order] = await db
    .insert(orders)
    .values({
      number: rows[0]?.next ?? 1001,
      contactId: contact.id,
      currency: 'NPR',
      subtotal: 1500,
      total: 1500,
      createdBy: 'ai',
      status: 'fulfilled',
      paysOnDelivery: true,
      fulfilledAt: new Date(),
      courier: 'Pathao',
      courierPlug: 'pathao',
      trackingNumber: `CHECK-${Date.now()}`,
    })
    .returning()
  if (!order) throw new Error('No order')
  const failed = async () =>
    (await db.select().from(orderEvents).where(eq(orderEvents.orderId, order.id))).filter(
      (e) => e.kind === 'attempt_failed',
    )
  const announced = async (type: string) =>
    (await db.select().from(shopEvents).where(eq(shopEvents.subjectId, order.id))).filter((e) => e.type === type).length
  const reread = async () => (await db.select().from(orders).where(eq(orders.id, order.id)))[0]

  try {
    await track('In_Transit')
    check('a parcel on its way records nothing', (await failed()).length === 0)

    const out = await track(OUT)
    await track(OUT)
    const outEvents = (await db.select().from(orderEvents).where(eq(orderEvents.orderId, order.id))).filter(
      (e) => e.kind === 'out_for_delivery',
    )
    check(
      'going out for delivery is recorded once, with the event a delivery-day note follows',
      out.outForDelivery === 1 && outEvents.length === 1 && (await announced('order.out_for_delivery')) === 1,
      JSON.stringify({ out, outEvents }),
    )

    const first = await track('Delivery_Failed')
    const events = await failed()
    check(
      'a failed attempt is recorded on the order, in the courier’s words',
      first.attemptFailed === 1 && events.length === 1 && events[0]?.detail === 'Pathao: Delivery_Failed',
      JSON.stringify({ first, events }),
    )
    check('and starts the event a routine follows up on', (await announced('order.attempt_failed')) === 1)
    check('the order says what the courier said', (await reread())?.courierStage === 'attempt_failed')

    const again = await track('Delivery_Failed')
    check(
      'the courier saying it again adds nothing',
      again.attemptFailed === 0 && (await failed()).length === 1,
      JSON.stringify(again),
    )

    await track('In_Transit')
    await track('On_Hold')
    check('a second attempt that fails is recorded again', (await failed()).length === 2)

    await track('Delivered')
    const after = await reread()
    check(
      'then delivered: marked delivered, with its own event',
      Boolean(after?.deliveredAt) && (await announced('order.delivered')) === 1,
      JSON.stringify({ deliveredAt: after?.deliveredAt, stage: after?.courierStage }),
    )
  } finally {
    await db.delete(shopEvents).where(eq(shopEvents.subjectId, order.id))
    await db.delete(orders).where(eq(orders.id, order.id))
    await db.delete(contacts).where(inArray(contacts.id, [contact.id]))
  }
})

const passed = results.filter((r) => r.ok).length
writeFileSync(
  new URL('./tracking.report.json', import.meta.url),
  `${JSON.stringify({ at: new Date().toISOString(), passed, total: results.length, results }, null, 2)}\n`,
)
log.info(`\n${passed}/${results.length} passed`)
process.exit(passed === results.length ? 0 : 1)
