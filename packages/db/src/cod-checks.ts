import { type CodCheck, phoneLooksWrong, samePhone } from '@harbor/shared'
import { and, gte, inArray, isNotNull, ne, or, sql } from 'drizzle-orm'
import type { Db } from './index.ts'
import { orders, workspaceSettings } from './schema.ts'

type Order = typeof orders.$inferSelect

/** Enough sent orders to an area before its returns say anything about it. */
const AREA_MIN = 20
/** Enough orders before "your usual order" means something. */
const USUAL_MIN = 20
/** An order this many times the usual one is worth a look. */
const BIG_TIMES = 3
/** Orders from the same buyer this close together are probably one order placed twice. */
const TWICE_MS = 48 * 60 * 60_000
const DAY_MS = 24 * 60 * 60_000

const isCash = (method: string | null) => Boolean(method && /\b(cash|cod)\b/i.test(method))

/** An order that is still to be sent and paid on delivery: the only kind these checks are for. */
export const isOpenCod = (o: Order) =>
  (o.status === 'pending' || o.status === 'confirmed') &&
  o.paymentStatus !== 'paid' &&
  (o.paysOnDelivery === true || (o.paysOnDelivery === null && isCash(o.paymentMethod)))

const tail = (phone: string | null) => (phone ?? '').replace(/\D/g, '').slice(-7)
const area = (city: string | null) => city?.trim().toLowerCase() || null
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/**
 * What the shop's own orders say about each open cash-on-delivery order: whether this buyer (same customer or phone)
 * had parcels come back or delivered, another open order placed just before, a phone that can't be right, a total far
 * above the shop's usual, and an area where many parcels come back. Only this shop's data, never other shops'; a new
 * buyer gets nothing against them, and an area or "usual order" needs enough orders first (an area's rate is pulled
 * toward the shop's own, so a few returns don't brand a town). Facts for the team and the shop's skills to weigh,
 * never a score that blocks anyone.
 */
export async function codChecks(db: Db, rows: Order[]): Promise<Map<string, CodCheck[]>> {
  const open = rows.filter(isOpenCod)
  const result = new Map<string, CodCheck[]>()
  if (open.length === 0) return result

  const contactIds = [...new Set(open.map((o) => o.contactId))]
  const tails = [...new Set(open.map((o) => tail(o.phone)).filter((t) => t.length === 7))]
  const cities = [...new Set(open.map((o) => area(o.city)).filter((c): c is string => Boolean(c)))]
  const currencies = [...new Set(open.map((o) => o.currency))]
  const yearAgo = new Date(Date.now() - 365 * DAY_MS)

  const [[shop], past, usual, areas] = await Promise.all([
    db.select({ country: workspaceSettings.country }).from(workspaceSettings),
    // The buyer's other orders, by customer or by the phone's last 7 digits (samePhone decides below).
    db
      .select({
        id: orders.id,
        number: orders.number,
        contactId: orders.contactId,
        phone: orders.phone,
        status: orders.status,
        deliveredAt: orders.deliveredAt,
        returnedAt: orders.returnedAt,
        createdAt: orders.createdAt,
      })
      .from(orders)
      .where(
        or(
          inArray(orders.contactId, contactIds),
          tails.length ? inArray(sql`right(regexp_replace(${orders.phone}, '[^0-9]', '', 'g'), 7)`, tails) : undefined,
        ),
      ),
    // The shop's usual order this year, per currency.
    db
      .select({
        currency: orders.currency,
        orders: sql<number>`count(*)::int`,
        median: sql<number>`percentile_cont(0.5) within group (order by ${orders.total})::float`,
      })
      .from(orders)
      .where(and(inArray(orders.currency, currencies), ne(orders.status, 'cancelled'), gte(orders.createdAt, yearAgo)))
      .groupBy(orders.currency),
    // Sent orders that ended this year, and how many came back: per area, and for the whole shop.
    cities.length
      ? db
          .select({
            city: sql<string | null>`lower(trim(${orders.city}))`,
            whole: sql<boolean>`grouping(lower(trim(${orders.city}))) = 1`,
            sent: sql<number>`count(*)::int`,
            back: sql<number>`count(${orders.returnedAt})::int`,
          })
          .from(orders)
          .where(and(or(isNotNull(orders.deliveredAt), isNotNull(orders.returnedAt)), gte(orders.fulfilledAt, yearAgo)))
          .groupBy(sql`rollup(lower(trim(${orders.city})))`)
      : Promise.resolve([]),
  ])

  const whole = areas.find((a) => a.whole && a.sent > 0)
  const shopRate = whole ? whole.back / whole.sent : 0

  for (const order of open) {
    const checks: CodCheck[] = []
    const mine = past.filter(
      (p) =>
        p.id !== order.id &&
        (p.contactId === order.contactId || (order.phone && samePhone(p.phone, order.phone, shop?.country))),
    )

    const back = mine.filter((p) => p.returnedAt)
    if (back.length === 1)
      checks.push({
        kind: 'care',
        text: `#${back[0]?.number} came back undelivered`,
        orders: back.map((p) => p.number),
      })
    else if (back.length > 1)
      checks.push({
        kind: 'care',
        text: `${back.length} orders came back undelivered`,
        orders: back.map((p) => p.number),
      })

    const twice = mine.filter(
      (p) =>
        (p.status === 'pending' || p.status === 'confirmed') &&
        Math.abs(p.createdAt.getTime() - order.createdAt.getTime()) < TWICE_MS,
    )
    if (twice.length === 1)
      checks.push({
        kind: 'care',
        text: `Also ordered #${twice[0]?.number}, still open`,
        orders: twice.map((p) => p.number),
      })
    else if (twice.length > 1)
      checks.push({
        kind: 'care',
        text: `${twice.length} other open orders from them`,
        orders: twice.map((p) => p.number),
      })

    if (order.phone && phoneLooksWrong(order.phone, shop?.country)) {
      checks.push({ kind: 'care', text: 'Phone number may be wrong' })
    }

    const usualHere = usual.find((u) => u.currency === order.currency)
    if (usualHere && usualHere.orders >= USUAL_MIN && usualHere.median > 0) {
      const times = Math.floor(order.total / usualHere.median)
      if (times >= BIG_TIMES) checks.push({ kind: 'care', text: `${times}× your usual order` })
    }

    // Pulled toward the shop's own rate by AREA_MIN orders' worth, so a handful of returns can't flag a town.
    const city = area(order.city)
    const here = city ? areas.find((a) => !a.whole && a.city === city) : undefined
    if (here && whole && here.sent >= AREA_MIN) {
      const rate = (here.back + AREA_MIN * shopRate) / (here.sent + AREA_MIN)
      if (rate >= Math.max(shopRate * 1.5, shopRate + 0.1)) {
        checks.push({
          kind: 'care',
          text: `${here.back} of ${here.sent} sent to ${order.city?.trim()} came back`,
        })
      }
    }

    const delivered = mine.filter((p) => p.deliveredAt && !p.returnedAt).length
    if (delivered > 0) checks.push({ kind: 'trust', text: `${plural(delivered, 'order')} delivered before` })

    if (checks.length) result.set(order.id, checks)
  }
  return result
}
