import { log } from '@harbor/log'
import { and, eq, gte, inArray, isNotNull, isNull, lt, notInArray, or, sql } from 'drizzle-orm'
import type { Db } from './index.ts'
import { notifyTeam } from './notifications.ts'
import { markLate } from './orders.ts'
import { orderEvents, orders } from './schema.ts'
import { inShop } from './tenant.ts'

const DAY_MS = 24 * 60 * 60_000
/** Enough delivered parcels (to a town, or in all) before their times say how long a parcel usually takes. */
const USUAL_MIN = 20
/** Without enough of the shop's own deliveries: a courier-booked parcel this many days out is late. */
const FALLBACK_DAYS = 5
/** Parcels sent longer ago than this are left alone: whatever happened to them is old news. */
const LOOK_BACK_DAYS = 30

const area = (city: string | null) => city?.trim().toLowerCase() || null
const days = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`

/**
 * How long the shop's parcels usually take, from its own deliveries this year: per town and for the whole shop, the
 * days within which 8 in 10 arrived (rounded up), once there are enough to say. Only parcels marked delivered count.
 */
async function usualDays(db: Db) {
  const rows = await db
    .select({
      city: sql<string | null>`lower(trim(${orders.city}))`,
      whole: sql<boolean>`grouping(lower(trim(${orders.city}))) = 1`,
      count: sql<number>`count(*)::int`,
      days: sql<number>`ceil(percentile_cont(0.8) within group (order by extract(epoch from ${orders.deliveredAt} - ${orders.fulfilledAt}) / 86400))::int`,
    })
    .from(orders)
    .where(
      and(
        isNotNull(orders.deliveredAt),
        isNotNull(orders.fulfilledAt),
        gte(orders.fulfilledAt, new Date(Date.now() - 365 * DAY_MS)),
      ),
    )
    .groupBy(sql`rollup(lower(trim(${orders.city})))`)
  const enough = rows.filter((r) => r.count >= USUAL_MIN)
  return {
    shop: enough.find((r) => r.whole)?.days ?? null,
    towns: new Map(enough.filter((r) => !r.whole && r.city).map((r) => [r.city as string, r.days])),
  }
}

/**
 * Sent parcels in the current shop that are past the shop's usual delivery time for their town (or the shop's, or
 * FALLBACK_DAYS for a courier-booked parcel when the shop has no history yet): each is marked late once, which tells
 * the team and starts the `order.late` event a routine can follow up on. Only parcels the shop actually follows are
 * judged, ones booked with a courier from the app or in a shop that marks deliveries, so a shop that never marks
 * delivered doesn't see every order go late. Ones out with the rider or after a failed attempt have their own events.
 * `only` limits it to some orders (checks).
 */
export async function findLateDeliveries(db: Db, now = new Date(), only?: string[]) {
  const usual = await usualDays(db)
  const out = await db
    .select({
      id: orders.id,
      number: orders.number,
      city: orders.city,
      plug: orders.courierPlug,
      fulfilledAt: orders.fulfilledAt,
    })
    .from(orders)
    .where(
      and(
        eq(orders.status, 'fulfilled'),
        isNull(orders.deliveredAt),
        isNull(orders.returnedAt),
        gte(orders.fulfilledAt, new Date(now.getTime() - LOOK_BACK_DAYS * DAY_MS)),
        lt(orders.fulfilledAt, new Date(now.getTime() - DAY_MS)),
        or(isNull(orders.courierStage), notInArray(orders.courierStage, ['out_for_delivery', 'attempt_failed'])),
        sql`not exists (select 1 from ${orderEvents} e where e.order_id = ${orders.id} and e.kind = 'late')`,
        only ? inArray(orders.id, only) : undefined,
      ),
    )
    .limit(500)

  let late = 0
  for (const order of out) {
    if (!order.fulfilledAt) continue
    const town = area(order.city)
    const townDays = town ? usual.towns.get(town) : undefined
    const due = townDays ?? usual.shop ?? (order.plug ? FALLBACK_DAYS : null)
    if (due === null) continue
    const sentDays = Math.floor((now.getTime() - order.fulfilledAt.getTime()) / DAY_MS)
    if (sentDays <= Math.max(due, 1)) continue
    const where = townDays !== undefined && order.city ? ` to ${order.city.trim()}` : ''
    const why = `sent ${days(sentDays)} ago; parcels${where} usually arrive within ${days(due)}`
    if (!(await markLate(db, order.id, why))) continue
    await notifyTeam(db, {
      kind: 'order',
      orderId: order.id,
      actorType: 'system',
      body: `Order #${order.number} is late: ${why}`,
    })
    late++
  }
  return { late }
}

/** Every shop with a parcel out in the last month, each in its own shop; run by the worker after tracking. */
export async function findAllLateDeliveries(db: Db) {
  const shops = await db
    .selectDistinct({ shopId: orders.shopId })
    .from(orders)
    .where(
      and(
        eq(orders.status, 'fulfilled'),
        isNull(orders.deliveredAt),
        isNull(orders.returnedAt),
        gte(orders.fulfilledAt, new Date(Date.now() - LOOK_BACK_DAYS * DAY_MS)),
      ),
    )
  for (const { shopId } of shops) {
    await inShop(shopId, () => findLateDeliveries(db)).catch((err) =>
      log.warn('[orders] late parcels not checked:', err instanceof Error ? err.message : err),
    )
  }
}
