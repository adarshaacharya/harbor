import { formatMoney } from '@omni/shared'
import { and, asc, eq, gt, ne, sql } from 'drizzle-orm'
import type { Db } from './index.ts'
import { shopToday } from './money.ts'
import { type Actor, markOrderPaid, OrderError } from './orders.ts'
import { orders } from './schema.ts'

/**
 * What a customer owes (a khata): the rest due on each order that wasn't cancelled, worked out from the orders, so it
 * can't drift from them. Cash-on-delivery orders not yet delivered aren't owed yet, so they're left out.
 */
export async function customerBalance(db: Db, contactId: string) {
  const rows = await db
    .select({
      id: orders.id,
      number: orders.number,
      currency: orders.currency,
      due: sql<number>`(${orders.total} - ${orders.amountPaid})::float`,
      payBy: orders.payBy,
      late: sql<boolean>`coalesce(${orders.payBy} < ${shopToday}, false)`,
      createdAt: orders.createdAt,
    })
    .from(orders)
    .where(
      and(
        eq(orders.contactId, contactId),
        ne(orders.status, 'cancelled'),
        ne(orders.status, 'pending'),
        ne(orders.paymentStatus, 'paid'),
        gt(sql`${orders.total} - ${orders.amountPaid}`, 0.005),
        sql`not (coalesce(${orders.paysOnDelivery}, false) and ${orders.deliveredAt} is null)`,
      ),
    )
    .orderBy(asc(orders.createdAt))
  const owed = rows.reduce((n, r) => n + r.due, 0)
  return {
    owed: Math.round(owed * 100) / 100,
    currency: rows[0]?.currency ?? null,
    orders: rows.map((r) => ({ id: r.id, number: r.number, due: r.due, payBy: r.payBy })),
    /** Owed on orders past the day the customer said they'd pay by. */
    overdue: Math.round(rows.filter((r) => r.late).reduce((n, r) => n + r.due, 0) * 100) / 100,
  }
}

/**
 * Money a customer paid toward what they owe, not for one order: it settles their oldest orders first, each through
 * markOrderPaid (so every order keeps its own payment event). More than they owe is refused.
 */
export async function receiveFromCustomer(db: Db, contactId: string, amount: number, actor: Actor) {
  const balance = await customerBalance(db, contactId)
  if (!(amount > 0)) throw new OrderError('Enter the amount received')
  if (amount > balance.owed + 0.005) {
    throw new OrderError(
      `They owe ${formatMoney(balance.owed, balance.currency ?? 'USD')}: record the rest as an advance on a new order`,
    )
  }
  let left = amount
  const settled: number[] = []
  for (const o of balance.orders) {
    if (left <= 0.005) break
    const part = Math.min(left, o.due)
    await markOrderPaid(db, o.id, actor, { amount: part })
    settled.push(o.number)
    left -= part
  }
  return { settled, ...(await customerBalance(db, contactId)) }
}
