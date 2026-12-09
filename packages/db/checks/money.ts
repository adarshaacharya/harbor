/**
 * Checks the Money page's numbers against made-up records in the dev shop: what's still to collect per courier,
 * a payout's collected, fees and net, an order marked paid, a refund, money in another currency kept apart, and
 * the accountant's ledger. The records are removed afterwards.
 *
 *   pnpm --filter @harbor/db check:money
 */

import { log } from '@harbor/log'
import {
  approvals,
  contacts,
  conversations,
  getDb,
  getWorkspace,
  inArray,
  inboxes,
  inShop,
  orders,
  payouts,
  sql,
} from '../src/index.ts'
import { moneyLedger, moneyOverview, ordersToCollect } from '../src/money.ts'

const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(sql`select shop_id as id from ai_settings limit 1`)
const shop = shops[0]
if (!shop) throw new Error('No shop in the dev database')

const COURIER = 'Check Courier'
const DAY = 86_400_000
let passed = 0
let total = 0
const check = (name: string, ok: boolean, detail = '') => {
  total++
  if (ok) passed++
  log.info(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}

await inShop(shop.id, async () => {
  const { currency } = await getWorkspace(db)
  const period = { from: new Date(Date.now() - 30 * DAY), to: new Date(Date.now() + DAY) }
  const before = await moneyOverview(db, period, currency)
  const made = { orders: [] as string[], payouts: [] as string[], approvals: [] as string[] }
  const [contact] = await db.insert(contacts).values({ name: 'Money check' }).returning({ id: contacts.id })
  const [inbox] = await db.select({ id: inboxes.id }).from(inboxes).limit(1)
  if (!contact || !inbox) throw new Error('The dev shop needs an inbox')
  const [chat] = await db
    .insert(conversations)
    .values({ inboxId: inbox.id, contactId: contact.id })
    .returning({ id: conversations.id })
  const { rows } = await db.execute<{ next: number }>(sql`select coalesce(max(number), 1000) + 1 as next from orders`)
  const next = rows[0]?.next ?? 1001
  const order = async (i: number, values: Partial<typeof orders.$inferInsert>) => {
    const [o] = await db
      .insert(orders)
      .values({
        number: next + i,
        contactId: contact.id,
        currency,
        subtotal: 1000,
        total: 1000,
        customerName: 'Check',
        phone: '9800000000',
        address: 'Kathmandu',
        createdBy: 'ai',
        status: 'fulfilled',
        confirmedAt: new Date(Date.now() - 11 * DAY),
        fulfilledAt: new Date(Date.now() - 10 * DAY),
        courier: COURIER,
        paysOnDelivery: true,
        ...values,
      })
      .returning({ id: orders.id })
    if (o) made.orders.push(o.id)
  }

  try {
    await order(0, { total: 2000, subtotal: 2000 })
    await order(1, { total: 1500, subtotal: 1500, amountPaid: 500 })
    await order(2, { currency: currency === 'USD' ? 'EUR' : 'USD', total: 40, subtotal: 40 })
    await order(3, { paymentStatus: 'paid', amountPaid: 1000, paidAt: new Date(Date.now() - DAY), courier: null })
    await order(4, { paymentStatus: 'paid', amountPaid: 1200, total: 1200, subtotal: 1200, paidAt: new Date() })
    const [p] = await db
      .insert(payouts)
      .values({
        source: COURIER,
        currency,
        paid: 1100,
        fees: 100,
        ordersPaid: 1,
        lines: [{ ref: 'X', amount: 1200, fee: 100, orderNumber: next + 4, status: 'paid' }],
      })
      .returning({ id: payouts.id })
    if (p) made.payouts.push(p.id)
    const [a] = await db
      .insert(approvals)
      .values({
        kind: 'refund',
        conversationId: chat?.id ?? '',
        summary: 'Check refund',
        status: 'approved',
        decidedAt: new Date(),
        payload: { amount: 300, currency, orderNumber: next + 3 },
      })
      .returning({ id: approvals.id })
    if (a) made.approvals.push(a.id)

    const after = await moneyOverview(db, period, currency)
    const line = after.toCollect.find((r) => r.source === COURIER && r.currency === currency)
    check(
      'to collect per courier: what is still due, partly paid included',
      line?.amount === 3000 && line.orders === 2,
      JSON.stringify(line),
    )
    check('overdue age counted from when it was sent', (line?.oldestDays ?? 0) >= 10)
    check(
      'another currency is kept apart from the total',
      after.totals.toCollect - before.totals.toCollect === 3000 &&
        Object.values(after.otherCurrencies.toCollect ?? {}).some((n) => n >= 40),
      JSON.stringify(after.otherCurrencies),
    )
    const payout = after.received.find((r) => r.kind === 'payout' && r.source === COURIER)
    check(
      'payout: collected, fees and net',
      payout?.collected === 1200 && payout.fees === 100 && payout.net === 1100,
      JSON.stringify(payout),
    )
    check(
      'an order marked paid counts once; the one the payout paid is not counted again',
      after.received.some((r) => r.kind === 'marked' && r.orderNumber === next + 3) &&
        !after.received.some((r) => r.kind === 'marked' && r.orderNumber === next + 4),
    )
    check('received total = payout net + marked paid', after.totals.received - before.totals.received === 1100 + 1000)
    check(
      'fees and refunds totals',
      after.totals.fees - before.totals.fees === 100 && after.totals.refunds - before.totals.refunds === 300,
    )
    const orders2 = await ordersToCollect(db, COURIER)
    check('the orders behind a courier line, oldest first', orders2.length === 3 && orders2.every((o) => o.days >= 10))
    const ledger = await moneyLedger(db, period)
    check(
      'accountant ledger: the payout, the payment and the refund',
      ledger.some((r) => r.type === 'Payout' && r.fee === 100) &&
        ledger.some((r) => r.type === 'Payment' && r.order === next + 3) &&
        ledger.some((r) => r.type === 'Refund' && r.moneyOut === 300),
    )
  } finally {
    if (made.approvals.length) await db.delete(approvals).where(inArray(approvals.id, made.approvals))
    if (made.payouts.length) await db.delete(payouts).where(inArray(payouts.id, made.payouts))
    if (made.orders.length) await db.delete(orders).where(inArray(orders.id, made.orders))
    if (chat) await db.delete(conversations).where(sql`id = ${chat.id}`)
    await db.delete(contacts).where(sql`id = ${contact.id}`)
  }
})
log.info(`\n${passed}/${total} passed`)
process.exit(passed === total ? 0 : 1)
