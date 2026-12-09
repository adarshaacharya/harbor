/**
 * Checks what the shop's own orders say about an open cash-on-delivery order, against made-up orders in the dev shop
 * (removed afterwards): a buyer whose parcel came back (by customer or by the same phone typed another way), one who
 * ordered twice, a phone that can't be right, a total far above the usual, an area where many parcels come back, a
 * buyer with deliveries behind them, and the orders that get nothing (a new buyer, one paid online, a quiet area).
 * The orders are in a made-up currency, so the shop's real ones don't move "the usual order". Writes what it saw to
 * cod-checks.report.json.
 *
 *   pnpm --filter @harbor/db check:cod
 */

import { writeFileSync } from 'node:fs'
import { log } from '@harbor/log'
import type { CodCheck } from '@harbor/shared'
import { contacts, getDb, inArray, inShop, listOrders, orders, sql } from '../src/index.ts'

const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(sql`select shop_id as id from ai_settings limit 1`)
const shop = shops[0]
if (!shop) throw new Error('No shop in the dev database')

const CURRENCY = 'XCK'
const DAY = 86_400_000
const results: { check: string; ok: boolean; detail: string }[] = []
const check = (name: string, ok: boolean, detail = '') => {
  results.push({ check: name, ok, detail })
  log.info(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}
// Phones no real customer has: 98 and 8 digits picked for this run.
const run = String(Date.now()).slice(-6)
const phone = (n: number) => `98${run}${String(n).padStart(2, '0')}`

await inShop(shop.id, async () => {
  const made = { orders: [] as string[], contacts: [] as string[] }
  const { rows } = await db.execute<{ next: number }>(sql`select coalesce(max(number), 1000) + 1 as next from orders`)
  let next = rows[0]?.next ?? 1001
  const contact = async (name: string) => {
    const [c] = await db.insert(contacts).values({ name }).returning({ id: contacts.id })
    if (!c) throw new Error('No contact')
    made.contacts.push(c.id)
    return c.id
  }
  const order = async (contactId: string, values: Partial<typeof orders.$inferInsert> = {}) => {
    const [o] = await db
      .insert(orders)
      .values({
        number: next++,
        contactId,
        currency: CURRENCY,
        subtotal: 1000,
        total: 1000,
        customerName: 'COD check',
        address: 'Main road',
        city: 'Okpur',
        createdBy: 'ai',
        status: 'pending',
        paysOnDelivery: true,
        ...values,
      })
      .returning({ id: orders.id, number: orders.number })
    if (!o) throw new Error('No order')
    made.orders.push(o.id)
    return o
  }
  const sent = (city: string, back: boolean, days = 20) => ({
    city,
    status: 'fulfilled' as const,
    confirmedAt: new Date(Date.now() - (days + 1) * DAY),
    fulfilledAt: new Date(Date.now() - days * DAY),
    ...(back
      ? { returnedAt: new Date(Date.now() - (days - 3) * DAY) }
      : { deliveredAt: new Date(Date.now() - (days - 2) * DAY) }),
  })
  const texts = (checks: CodCheck[], kind?: CodCheck['kind']) =>
    checks.filter((c) => !kind || c.kind === kind).map((c) => c.text)

  try {
    // The shop's history: 60 delivered to Okpur, 15 of 25 back from Checkpur, 5 of 5 back from Fewpur.
    const bulk = await contact('COD check: past buyers')
    for (let i = 0; i < 60; i++) await order(bulk, { phone: phone(0), ...sent('Okpur', false) })
    for (let i = 0; i < 25; i++) await order(bulk, { phone: phone(0), ...sent('Checkpur', i < 15) })
    for (let i = 0; i < 5; i++) await order(bulk, { phone: phone(0), ...sent('Fewpur', true) })

    const fresh = await order(await contact('COD check: new buyer'), { phone: phone(1) })

    const repeat = await contact('COD check: came back before')
    const backBefore = await order(repeat, { phone: phone(2), ...sent('Okpur', true, 40) })
    await order(repeat, { phone: phone(2), ...sent('Okpur', false, 30) })
    const repeatNow = await order(repeat, { phone: phone(2) })

    const sameA = await contact('COD check: phone A')
    const backByPhone = await order(sameA, { phone: phone(3), ...sent('Okpur', true) })
    const samePhoneNow = await order(await contact('COD check: phone B'), {
      phone: `+977 ${phone(3).slice(0, 3)}-${phone(3).slice(3)}`,
    })

    const twiceBuyer = await contact('COD check: twice')
    const first = await order(twiceBuyer, { phone: phone(4), createdAt: new Date(Date.now() - 60 * 60_000) })
    const second = await order(twiceBuyer, { phone: phone(4) })

    const wrongPhone = await order(await contact('COD check: wrong phone'), { phone: '+97798412345678' })
    const big = await order(await contact('COD check: big'), { phone: phone(5), subtotal: 3600, total: 3600 })
    const risky = await order(await contact('COD check: Checkpur'), { phone: phone(6), city: 'Checkpur' })
    const few = await order(await contact('COD check: Fewpur'), { phone: phone(7), city: ' fewpur ' })

    const paidOnline = await contact('COD check: paid online')
    await order(paidOnline, { phone: phone(8), ...sent('Okpur', true) })
    const online = await order(paidOnline, { phone: phone(8), paysOnDelivery: false, paymentMethod: 'eSewa' })
    const cashWords = await order(paidOnline, {
      phone: phone(8),
      paysOnDelivery: null,
      paymentMethod: 'Cash on delivery',
    })

    const views = await listOrders(db, {
      ids: [repeatNow, samePhoneNow, fresh, first, second, wrongPhone, big, risky, few, online, cashWords].map(
        (o) => o.id,
      ),
    })
    const of = (o: { id: string }) => views.find((v) => v.id === o.id)?.codChecks ?? []

    check('a new buyer gets nothing against them', of(fresh).length === 0, JSON.stringify(of(fresh)))
    check(
      'a parcel that came back is named',
      texts(of(repeatNow), 'care').includes(`#${backBefore.number} came back undelivered`),
      JSON.stringify(of(repeatNow)),
    )
    check(
      'and the parcel that arrived counts for them',
      texts(of(repeatNow), 'trust').includes('1 order delivered before'),
      JSON.stringify(of(repeatNow)),
    )
    check(
      'the same phone typed another way, under another name, is the same buyer',
      texts(of(samePhoneNow), 'care').includes(`#${backByPhone.number} came back undelivered`),
      JSON.stringify(of(samePhoneNow)),
    )
    check(
      'two open orders an hour apart point at each other',
      texts(of(first)).includes(`Also ordered #${second.number}, still open`) &&
        texts(of(second)).includes(`Also ordered #${first.number}, still open`),
      JSON.stringify([of(first), of(second)]),
    )
    check(
      'a phone that can’t be right',
      texts(of(wrongPhone)).includes('Phone number may be wrong'),
      JSON.stringify(of(wrongPhone)),
    )
    check('a total far above the usual', texts(of(big)).includes('3× your usual order'), JSON.stringify(of(big)))
    check(
      'an area where many parcels come back',
      texts(of(risky)).includes('15 of 25 sent to Checkpur came back'),
      JSON.stringify(of(risky)),
    )
    check('a few returns don’t brand a town', of(few).length === 0, JSON.stringify(of(few)))
    check('an order paid online gets nothing', of(online).length === 0, JSON.stringify(of(online)))
    check(
      'cash on delivery written only as the payment method still counts',
      texts(of(cashWords), 'care').some((t) => t.endsWith('came back undelivered')),
      JSON.stringify(of(cashWords)),
    )
  } finally {
    if (made.orders.length) await db.delete(orders).where(inArray(orders.id, made.orders))
    if (made.contacts.length) await db.delete(contacts).where(inArray(contacts.id, made.contacts))
  }
})

const passed = results.filter((r) => r.ok).length
writeFileSync(
  new URL('./cod-checks.report.json', import.meta.url),
  `${JSON.stringify({ at: new Date().toISOString(), passed, total: results.length, results }, null, 2)}\n`,
)
log.info(`\n${passed}/${results.length} passed`)
process.exit(passed === results.length ? 0 : 1)
