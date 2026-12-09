/**
 * Checks asking the shop's cash-on-delivery advance on one order, against a made-up order in the dev shop (removed
 * afterwards, the shop's advance setting put back): a small order asks none, then asks the shop's advance once the
 * AI asked it for that order, on the payment details and the payment page alike; an order with a payment already is
 * refused; and with no advance set, none is asked. No AI is called. Writes what it saw to advance.report.json.
 *
 *   pnpm --filter @harbor/payments check:advance
 */

import { writeFileSync } from 'node:fs'
import {
  askOrderAdvance,
  contacts,
  eq,
  forgetTemporaryItems,
  getDb,
  inArray,
  inShop,
  OrderError,
  orders,
  paymentMethods,
  sql,
} from '@harbor/db'
import { log } from '@harbor/log'
import { amountsDue, paymentDetailsText, paymentOptions } from '../src/service.ts'

const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(sql`select shop_id as id from ai_settings limit 1`)
const shop = shops[0]
if (!shop) throw new Error('No shop in the dev database')

const results: { check: string; ok: boolean; detail: string }[] = []
const check = (name: string, ok: boolean, detail = '') => {
  results.push({ check: name, ok, detail })
  log.info(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}

const since = new Date()
await inShop(shop.id, async () => {
  const made = { orders: [] as string[], contacts: [] as string[] }
  const [cash] = await db.select().from(paymentMethods).where(eq(paymentMethods.kind, 'cash')).limit(1)
  const [added] = cash
    ? []
    : await db
        .insert(paymentMethods)
        .values({ kind: 'cash', name: 'Cash on delivery', instructions: '', enabled: true })
        .returning({ id: paymentMethods.id })
  const cashId = cash?.id ?? added?.id
  if (!cashId) throw new Error('No cash method')
  const setAdvance = (advance: typeof paymentMethods.$inferInsert.advance) =>
    db.update(paymentMethods).set({ advance, enabled: true }).where(eq(paymentMethods.id, cashId))
  const { rows } = await db.execute<{ next: number }>(sql`select coalesce(max(number), 1000) + 1 as next from orders`)
  let next = rows[0]?.next ?? 1001
  const [contact] = await db.insert(contacts).values({ name: 'Advance check' }).returning({ id: contacts.id })
  if (!contact) throw new Error('No contact')
  made.contacts.push(contact.id)
  const order = async (values: Partial<typeof orders.$inferInsert> = {}) => {
    const [o] = await db
      .insert(orders)
      .values({
        number: next++,
        contactId: contact.id,
        currency: 'NPR',
        subtotal: 2500,
        total: 2500,
        createdBy: 'ai',
        status: 'confirmed',
        paysOnDelivery: true,
        paymentMethod: 'Cash on delivery',
        ...values,
      })
      .returning()
    if (!o) throw new Error('No order')
    made.orders.push(o.id)
    return o
  }
  const reread = async (id: string) => {
    const [o] = await db.select().from(orders).where(eq(orders.id, id))
    if (!o) throw new Error('Order gone')
    return o
  }

  try {
    // NPR 200 first on orders of NPR 5,000 or more.
    await setAdvance({ type: 'fixed', value: 200, minTotal: 5000 })
    const small = await order()
    check('a small order asks no advance', (await amountsDue(db, small)).advance === null)

    await askOrderAdvance(db, small.id, 'a past parcel came back')
    const asked = await reread(small.id)
    check('asking it marks the order', asked.askAdvance)
    const due = await amountsDue(db, asked)
    check('then it asks the shop’s advance', due.advance === 200, JSON.stringify(due))
    const text = paymentDetailsText(await paymentOptions(db, small.id))
    check('and the payment details say so', /NPR\s?200 now as an advance and NPR\s?2,300 on delivery/.test(text), text)

    const percent = await order({ subtotal: 3000, total: 3000 })
    await setAdvance({ type: 'percent', value: 10, minTotal: 5000 })
    await askOrderAdvance(db, percent.id, 'a past parcel came back')
    check(
      'a percent advance is worked out from the order',
      (await amountsDue(db, await reread(percent.id))).advance === 300,
    )

    const partPaid = await order({ amountPaid: 500, paymentStatus: 'partial' })
    let refused = ''
    try {
      await askOrderAdvance(db, partPaid.id, 'a past parcel came back')
    } catch (err) {
      if (err instanceof OrderError) refused = err.message
    }
    check('an order with a payment already is refused', /already has a payment/.test(refused), refused)

    const sent = await order({ status: 'fulfilled' })
    refused = ''
    try {
      await askOrderAdvance(db, sent.id, 'a past parcel came back')
    } catch (err) {
      if (err instanceof OrderError) refused = err.message
    }
    check('a sent order is refused', refused !== '', refused)

    await setAdvance(null)
    check('with no advance set, none is asked', (await amountsDue(db, await reread(small.id))).advance === null)
  } finally {
    if (made.orders.length) await db.delete(orders).where(inArray(orders.id, made.orders))
    if (made.contacts.length) await db.delete(contacts).where(inArray(contacts.id, made.contacts))
    if (cash) {
      await db
        .update(paymentMethods)
        .set({ advance: cash.advance, enabled: cash.enabled })
        .where(eq(paymentMethods.id, cash.id))
    }
    if (added) await db.delete(paymentMethods).where(eq(paymentMethods.id, added.id))
    await forgetTemporaryItems(db, since)
  }
})

const passed = results.filter((r) => r.ok).length
writeFileSync(
  new URL('./advance.report.json', import.meta.url),
  `${JSON.stringify({ at: new Date().toISOString(), passed, total: results.length, results }, null, 2)}\n`,
)
log.info(`\n${passed}/${results.length} passed`)
process.exit(passed === results.length ? 0 : 1)
