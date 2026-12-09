import { randomBytes } from 'node:crypto'
import { formatMoney, type LedgerItem, type OwingCustomer } from '@harbor/shared'
import { and, asc, eq, gt, isNull, ne, sql } from 'drizzle-orm'
import type { Db } from './index.ts'
import { shopToday } from './money.ts'
import { type Actor, markOrderPaid, OrderError } from './orders.ts'
import { contacts, orders } from './schema.ts'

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
    history: rows.length
      ? await ledgerHistory(
          db,
          contactId,
          rows.map((r) => r.id),
        )
      : [],
  }
}

/** Newest first: the orders still owed on, payments and promised days on them, and reminders sent about them. */
async function ledgerHistory(db: Db, contactId: string, orderIds: string[]) {
  const ids = sql.join(
    orderIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  )
  const { rows } = await db.execute<LedgerItem>(sql`
    select * from (
      select 'order' as kind, to_json(o.created_at)#>>'{}' as at, o.number as "orderNumber", o.total::float as amount,
        null as detail, 'system' as by
      from orders o where o.id in (${ids})
      union all
      select e.kind::text, to_json(e.created_at)#>>'{}', o.number, e.amount::float, e.detail, e.actor_type::text
      from order_events e join orders o on o.id = e.order_id
      where e.order_id in (${ids}) and e.kind in ('paid', 'pay_by')
      union all
      select 'reminder', to_json(ge.created_at)#>>'{}', o.number, null, null, 'ai'
      from goal_events ge join goals g on g.id = ge.goal_id left join orders o on o.id = g.order_id
      where ge.kind = 'messaged' and g.contact_id = ${contactId}
        and (g.kind = 'collect_payment' or g.order_id in (${ids}))
    ) h order by at desc limit 30`)
  return rows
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

/** The token of a customer's statement link (what they owe, how to pay), made once and kept so a sent link works. */
export async function statementToken(db: Db, contactId: string) {
  const [made] = await db
    .update(contacts)
    .set({ statementToken: randomBytes(18).toString('base64url') })
    .where(and(eq(contacts.id, contactId), isNull(contacts.statementToken)))
    .returning({ token: contacts.statementToken })
  if (made?.token) return made.token
  const [row] = await db.select({ token: contacts.statementToken }).from(contacts).where(eq(contacts.id, contactId))
  return row?.token ?? undefined
}

/** The customer behind a statement link, with their shop, for the public page. Read before the shop is known. */
export async function statementContact(db: Db, token: string) {
  const [row] = await db
    .select({ id: contacts.id, shopId: contacts.shopId, name: contacts.name, phone: contacts.phone })
    .from(contacts)
    .where(eq(contacts.statementToken, token))
  return row
}

/**
 * Every customer who owes the shop on credit (a day to pay by, or part paid), most owed first: the khata across the
 * shop, worked out from the orders.
 */
export async function customersOwing(db: Db): Promise<OwingCustomer[]> {
  const { rows } = await db.execute<OwingCustomer>(sql`
    with owed as (
      select o.id, o.contact_id, o.number, o.currency, o.pay_by, o.created_at, (o.total - o.amount_paid) as due
      from orders o
      where o.contact_id is not null and o.status not in ('cancelled', 'pending') and o.payment_status <> 'paid'
        and o.total - o.amount_paid > 0.005
        and not (coalesce(o.pays_on_delivery, false) and o.delivered_at is null)
        -- Credit only: a day to pay by, or part paid. An order waiting for its online payment isn't owed on credit
        -- (it's under To collect).
        and (o.pay_by is not null or o.payment_status = 'partial')
    ),
    reminders as (
      select g.contact_id, max(e.created_at) as last_at, count(e.id)::int as sent,
        bool_or(g.status = 'active') as active
      from goals g
      left join goal_events e on e.goal_id = g.id and e.kind = 'messaged'
      where g.kind = 'collect_payment' or g.order_id in (select id from owed)
      group by g.contact_id
    )
    select c.id as "contactId",
      (select cv.id from conversations cv where cv.contact_id = c.id order by cv.last_message_at desc nulls last limit 1)
        as "conversationId",
      coalesce(nullif(c.name, ''), c.phone, 'A customer') as name,
      min(owed.currency) as currency,
      round(sum(owed.due)::numeric, 2)::float as owed,
      array_agg(owed.number order by owed.created_at) as orders,
      min(owed.pay_by)::text as "payBy",
      (${shopToday} - min(owed.pay_by))::int as "lateDays",
      coalesce((select e.actor_type = 'ai' from order_events e
        where e.order_id = any(array_agg(owed.id)) and e.kind = 'pay_by'
        order by e.created_at desc limit 1), false) as promised,
      to_json(max(r.last_at))#>>'{}' as "lastReminderAt",
      coalesce(max(r.sent), 0)::int as reminders,
      coalesce(bool_or(r.active), false) as reminding
    from owed
    join contacts c on c.id = owed.contact_id
    left join reminders r on r.contact_id = c.id
    group by c.id
    order by owed desc
    limit 500`)
  return rows
}
