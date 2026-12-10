import type {
  ExpenseItem,
  MoneyIn,
  MoneyOut,
  MoneyOverview,
  OrderProfit,
  PayoutDetail,
  SalesProfit,
  ToCollect,
  ToCollectOrder,
} from '@harbor/shared'
import { and, desc, eq, gte, lt, sql } from 'drizzle-orm'
import type { Db } from './index.ts'
import { PurchaseOrderError, supplierBills } from './purchase-orders.ts'
import { expenses, purchaseOrders } from './schema.ts'
import { aiSpendBetween } from './usage.ts'

/**
 * The shop's money for the Money page: what's still to come in, what came in, and what went out (fees, refunds).
 * Every figure is built from rows the owner can open: orders, payouts, online payments and approved refunds.
 */

export type MoneyPeriod = { from: Date; to: Date }

const NOT_SENT = 'Not sent yet'
const ONLINE = 'Waiting for online payment'
const CREDIT = 'Owed by customers'

/** Today in the shop's timezone (the shop in scope), so a pay-by day turns late at the shop's midnight. */
export const shopToday = sql`(now() at time zone (select timezone from workspace_settings))::date`

/** The orders behind "to collect", grouped by who holds the money. Now, not for a period. */
async function toCollect(db: Db) {
  const { rows } = await db.execute<ToCollect>(sql`
    select
      case
        when pay_by is not null then ${CREDIT}
        when status = 'fulfilled' then coalesce(nullif(trim(courier), ''), 'Sent, no courier')
        when coalesce(pays_on_delivery, true) then ${NOT_SENT}
        else ${ONLINE}
      end as source,
      currency,
      count(*)::int as orders,
      sum(total - amount_paid)::float as amount,
      extract(day from now() - min(coalesce(fulfilled_at, confirmed_at, created_at)))::int as "oldestDays",
      (count(*) filter (where pay_by < ${shopToday}))::int as overdue
    from orders
    where status in ('confirmed', 'fulfilled') and payment_status <> 'paid' and total > amount_paid
    group by 1, 2
    order by 4 desc`)
  return rows
}

/** The open orders one "to collect" line is made of. */
export async function ordersToCollect(db: Db, source: string) {
  const { rows } = await db.execute<ToCollectOrder>(sql`
    select number, coalesce(nullif(customer_name, ''), phone, '') as customer, (total - amount_paid)::float as due, currency,
      coalesce(fulfilled_at, confirmed_at, created_at) as since,
      extract(day from now() - coalesce(fulfilled_at, confirmed_at, created_at))::int as days, tracking_number as tracking,
      pay_by::text as "payBy", (pay_by < ${shopToday}) as overdue
    from orders
    where status in ('confirmed', 'fulfilled') and payment_status <> 'paid' and total > amount_paid
      and case
        when pay_by is not null then ${CREDIT}
        when status = 'fulfilled' then coalesce(nullif(trim(courier), ''), 'Sent, no courier')
        when coalesce(pays_on_delivery, true) then ${NOT_SENT}
        else ${ONLINE}
      end = ${source}
    order by pay_by asc nulls last, since asc
    limit 500`)
  return rows
}

/** Money that reached the shop in the period: payouts, online payments, and orders a teammate marked paid. */
async function moneyIn(db: Db, { from, to }: MoneyPeriod) {
  const { rows } = await db.execute<MoneyIn>(sql`
    with period_payouts as (
      select * from payouts where created_at >= ${from} and created_at < ${to}
    ),
    paid_online as (
      select o.id as order_id, o.number, a.provider, a.amount::float as amount, a.currency, coalesce(a.checked_at, a.created_at) as at
      from payment_attempts a join payments p on p.id = a.payment_id join orders o on o.id = p.order_id
      where a.status = 'paid' and coalesce(a.checked_at, a.created_at) >= ${from} and coalesce(a.checked_at, a.created_at) < ${to}
    ),
    from_payouts as (
      select (l->>'orderNumber')::int as number from payouts, jsonb_array_elements(lines) l
      where l->>'status' = 'paid' and l->>'orderNumber' is not null
    )
    select 'payout' as kind, id::text as id, created_at as at, source, orders_paid as orders,
      (paid + fees)::float as collected, fees::float as fees, paid::float as net, currency, null::int as "orderNumber"
    from period_payouts
    union all
    select 'online', number::text, at, initcap(provider), 1, amount, 0, amount, currency, number from paid_online
    union all
    select 'marked', o.number::text, o.paid_at, 'Marked paid', 1, o.amount_paid::float, 0, o.amount_paid::float,
      o.currency, o.number
    from orders o
    where o.payment_status = 'paid' and o.paid_at >= ${from} and o.paid_at < ${to}
      and o.number not in (select number from from_payouts)
      and o.id not in (select order_id from paid_online)
    order by at desc
    limit 500`)
  return rows
}

/** Money that went out in the period: what payers kept as fees, and refunds the owner approved. */
async function moneyOut(db: Db, { from, to }: MoneyPeriod) {
  const { rows } = await db.execute<MoneyOut>(sql`
    select 'fee' as kind, created_at as at, source, fees::float as amount, currency, null::int as "orderNumber"
    from payouts where fees > 0 and created_at >= ${from} and created_at < ${to}
    union all
    select 'refund', decided_at, 'Refund', (payload->>'amount')::float, coalesce(nullif(payload->>'currency', ''), ''),
      (payload->>'orderNumber')::int
    from approvals
    where kind = 'refund' and status = 'approved' and decided_at >= ${from} and decided_at < ${to}
    order by at desc
    limit 500`)
  return rows
}

/** Everything the Money page shows for one period: totals in the shop's currency, and any other currency apart. */
/** What the shop spent in the period, newest first. */
export async function expensesIn(db: Db, period: MoneyPeriod): Promise<ExpenseItem[]> {
  const day = (d: Date) => d.toISOString().slice(0, 10)
  const rows = await db
    .select()
    .from(expenses)
    .where(and(gte(expenses.spentOn, day(period.from)), lt(expenses.spentOn, day(period.to))))
    .orderBy(desc(expenses.spentOn), desc(expenses.createdAt))
  return rows.map((e) => ({
    id: e.id,
    spentOn: e.spentOn,
    amount: e.amount,
    currency: e.currency,
    category: e.category,
    note: e.note,
    createdBy: e.createdBy,
  }))
}

// What an order sold for, for profit: after its discount, without tax (when prices included it) or delivery.
const netSales = sql`o.subtotal - o.discount - case when o.tax_included then o.tax else 0 end`

/**
 * Profit on the orders placed in the period and not cancelled or returned, in the shop's currency. Each line's cost
 * is what the item cost when it was sold; an order with an item that has no cost is left out, not counted as free.
 */
export async function salesProfit(db: Db, { from, to }: MoneyPeriod, currency: string): Promise<SalesProfit> {
  const { rows } = await db.execute<SalesProfit>(sql`
    with o as (
      select ${netSales} as net, sum(i.unit_cost * i.quantity) as cost, bool_and(i.unit_cost is not null) as costed
      from orders o join order_items i on i.order_id = o.id
      where o.status in ('confirmed', 'fulfilled') and o.returned_at is null and o.currency = ${currency}
        and o.created_at >= ${from} and o.created_at < ${to}
      group by o.id
    )
    select coalesce(sum(net - cost) filter (where costed), 0)::float as profit,
      coalesce(sum(net) filter (where costed), 0)::float as sales,
      (count(*) filter (where costed))::int as orders,
      (count(*) filter (where not costed))::int as uncosted
    from o`)
  return rows[0] ?? { profit: 0, sales: 0, orders: 0, uncosted: 0 }
}

/** One order's profit, for the people who see the shop's money. */
export async function orderProfit(db: Db, id: string): Promise<OrderProfit | undefined> {
  const { rows } = await db.execute<OrderProfit>(sql`
    select (${netSales})::float as sales,
      coalesce(sum(i.unit_cost * i.quantity), 0)::float as cost,
      case when bool_and(i.unit_cost is not null) then (${netSales} - sum(i.unit_cost * i.quantity))::float end
        as profit,
      (count(*) filter (where i.unit_cost is null))::int as uncosted
    from orders o join order_items i on i.order_id = o.id
    where o.id = ${id}
    group by o.id`)
  return rows[0]
}

export async function moneyOverview(db: Db, period: MoneyPeriod, currency: string) {
  const [collect, received, out, spent, owed, profit, aiUsd] = await Promise.all([
    toCollect(db),
    moneyIn(db, period),
    moneyOut(db, period),
    expensesIn(db, period),
    supplierBills(db),
    salesProfit(db, period, currency),
    aiSpendBetween(db, period.from, period.to),
  ])
  const byCurrency = (list: { currency: string; value: number }[]) => {
    const sums: Record<string, number> = {}
    // A refund recorded before currencies were kept is in the shop's currency.
    for (const r of list) sums[r.currency || currency] = (sums[r.currency || currency] ?? 0) + r.value
    const { [currency]: own = 0, ...others } = sums
    return { own, others }
  }
  const parts = {
    toCollect: byCurrency(collect.map((r) => ({ currency: r.currency, value: r.amount }))),
    received: byCurrency(received.map((r) => ({ currency: r.currency, value: r.net }))),
    fees: byCurrency(out.filter((o) => o.kind === 'fee').map((o) => ({ currency: o.currency, value: o.amount }))),
    refunds: byCurrency(out.filter((o) => o.kind === 'refund').map((o) => ({ currency: o.currency, value: o.amount }))),
    // The AI is billed in US dollars: an expense like the others, apart unless the shop sells in USD.
    expenses: byCurrency([
      ...spent.map((e) => ({ currency: e.currency, value: e.amount })),
      ...(aiUsd > 0 ? [{ currency: 'USD', value: Math.round(aiUsd * 100) / 100 }] : []),
    ]),
  }
  return {
    currency,
    totals: {
      toCollect: parts.toCollect.own,
      received: parts.received.own,
      fees: parts.fees.own,
      refunds: parts.refunds.own,
      expenses: parts.expenses.own,
      left: parts.received.own - parts.fees.own - parts.refunds.own - parts.expenses.own,
    },
    otherCurrencies: Object.fromEntries(
      Object.entries(parts)
        .filter(([, p]) => Object.keys(p.others).length)
        .map(([key, p]) => [key, p.others]),
    ),
    toCollect: collect,
    received: received.map((r) => ({ ...r, currency: r.currency || currency })),
    out: out.map((o) => ({ ...o, currency: o.currency || currency })),
    expenses: spent,
    aiCostUsd: aiUsd,
    owed,
    profit,
  } satisfies MoneyOverview
}

/** One payout as its statement: every line, matched to an order or not. */
export async function getPayout(db: Db, id: string) {
  const { rows } = await db.execute<PayoutDetail>(sql`
    select id::text, created_at as at, source, reference, currency, paid::float, fees::float, orders_paid as "ordersPaid", lines
    from payouts where id = ${id}::uuid`)
  return rows[0]
}

/** The period's money movements as a ledger for the shop's accountant, oldest first. */
export async function moneyLedger(db: Db, period: MoneyPeriod) {
  const [received, out, spent] = await Promise.all([moneyIn(db, period), moneyOut(db, period), expensesIn(db, period)])
  return [
    ...spent.map((e) => ({
      at: e.spentOn,
      type: 'Expense',
      source: e.note ? `${e.category}: ${e.note}` : e.category,
      order: null,
      orders: 0,
      moneyIn: 0,
      fee: 0,
      moneyOut: e.amount,
      net: -e.amount,
      currency: e.currency,
    })),
    ...received.map((r) => ({
      at: r.at,
      type: { payout: 'Payout', online: 'Online payment', marked: 'Payment' }[r.kind],
      source: r.source,
      order: r.orderNumber,
      orders: r.orders,
      moneyIn: r.collected,
      fee: r.fees,
      moneyOut: 0,
      net: r.net,
      currency: r.currency,
    })),
    ...out
      .filter((o) => o.kind === 'refund')
      .map((o) => ({
        at: o.at,
        type: 'Refund',
        source: o.source,
        order: o.orderNumber,
        orders: 1,
        moneyIn: 0,
        fee: 0,
        moneyOut: o.amount,
        net: -o.amount,
        currency: o.currency,
      })),
  ].sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime())
}

/** Records something the shop spent; its currency is the shop's. */
export async function addExpense(
  db: Db,
  input: {
    spentOn: string
    amount: number
    category: string
    note?: string | null
    currency: string
    purchaseOrderId?: string | null
  },
  by: { createdBy: 'user' | 'ai'; userId?: string | null },
) {
  // Checked inside the shop: a foreign key alone would accept another shop's order.
  if (input.purchaseOrderId) {
    const [order] = await db
      .select({ id: purchaseOrders.id })
      .from(purchaseOrders)
      .where(eq(purchaseOrders.id, input.purchaseOrderId))
    if (!order) throw new PurchaseOrderError('No such order to a supplier')
  }
  const [row] = await db
    .insert(expenses)
    .values({ ...input, note: input.note || null, createdBy: by.createdBy, createdByUserId: by.userId ?? null })
    .returning({ id: expenses.id })
  if (!row) throw new Error('expense insert failed')
  return row.id
}
