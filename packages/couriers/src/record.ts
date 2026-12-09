import { and, type Db, gte, isNotNull, orders, sql } from '@harbor/db'

const DAY_MS = 24 * 60 * 60_000
/** How far back a courier's record goes: recent enough to reflect how it delivers now. */
const LOOK_BACK_DAYS = 180
/** Parcels to a town that settled (delivered or came back) before the town's own record is used. */
const TOWN_MIN = 5

export type CourierRecord = {
  /** As written on the orders: the courier's name, booked here or typed in. */
  courier: string
  /** The town the record is for, or null for all the shop's parcels. */
  town: string | null
  sent: number
  delivered: number
  returned: number
  /** Of the parcels that settled (delivered or came back); still on the way don't count. */
  deliveredPct: number | null
  returnedPct: number | null
  /** Days from sent to delivered, for half the delivered parcels or fewer. */
  usualDays: number | null
}

const town = (city: string | null | undefined) => city?.trim().toLowerCase() || null
const pct = (n: number, of: number) => (of ? Math.round((n / of) * 100) : null)

/**
 * How each courier has done for this shop over the last six months, from its own orders: parcels sent, how many of
 * the settled ones were delivered or came back, and how many days delivery usually took. For `city` when the courier
 * has enough settled parcels there, else across all the shop's parcels. Couriers the shop rarely uses still show, with
 * small numbers, so the AI can say how little there is to go on.
 */
export async function courierRecord(db: Db, city?: string | null, now = new Date()): Promise<CourierRecord[]> {
  const place = town(city)
  const inTown = place ? sql`lower(trim(${orders.city})) = ${place}` : sql`false`
  const days = sql`extract(epoch from ${orders.deliveredAt} - ${orders.fulfilledAt}) / 86400`
  const rows = await db
    .select({
      courier: sql<string>`trim(${orders.courier})`,
      sent: sql<number>`count(*)::int`,
      delivered: sql<number>`count(${orders.deliveredAt})::int`,
      returned: sql<number>`count(*) filter (where ${orders.returnedAt} is not null and ${orders.deliveredAt} is null)::int`,
      usualDays: sql<number | null>`round(percentile_cont(0.5) within group (order by ${days}))::int`,
      townSent: sql<number>`count(*) filter (where ${inTown})::int`,
      townDelivered: sql<number>`count(${orders.deliveredAt}) filter (where ${inTown})::int`,
      townReturned: sql<number>`count(*) filter (where ${inTown} and ${orders.returnedAt} is not null and ${orders.deliveredAt} is null)::int`,
      townUsualDays: sql<
        number | null
      >`round(percentile_cont(0.5) within group (order by ${days}) filter (where ${inTown}))::int`,
    })
    .from(orders)
    .where(
      and(
        isNotNull(orders.courier),
        sql`trim(${orders.courier}) <> ''`,
        isNotNull(orders.fulfilledAt),
        gte(orders.fulfilledAt, new Date(now.getTime() - LOOK_BACK_DAYS * DAY_MS)),
      ),
    )
    .groupBy(sql`trim(${orders.courier})`)
  return rows
    .map((r) => {
      const local = place !== null && r.townDelivered + r.townReturned >= TOWN_MIN
      const [sent, delivered, returned, usualDays] = local
        ? [r.townSent, r.townDelivered, r.townReturned, r.townUsualDays]
        : [r.sent, r.delivered, r.returned, r.usualDays]
      const settled = delivered + returned
      return {
        courier: r.courier,
        town: local ? (city?.trim() ?? null) : null,
        sent,
        delivered,
        returned,
        deliveredPct: pct(delivered, settled),
        returnedPct: pct(returned, settled),
        usualDays: delivered ? usualDays : null,
      }
    })
    .sort((a, b) => b.sent - a.sent)
}

/** What a record says, without whose or where: "42 sent, 95% delivered, usually in 2 days, 5% came back". */
export function recordFacts(r: CourierRecord) {
  if (r.deliveredPct === null) return `${r.sent} sent, none delivered or back yet`
  const speed = r.usualDays === null ? '' : `, usually in ${r.usualDays} ${r.usualDays === 1 ? 'day' : 'days'}`
  return `${r.sent} sent, ${r.deliveredPct}% delivered${speed}, ${r.returnedPct}% came back`
}

/** One courier's record in a line: "Pathao, in Pokhara: 42 sent, 95% delivered, usually in 2 days, 5% came back". */
export function recordLine(r: CourierRecord) {
  return `${r.courier}, ${r.town ? `in ${r.town}` : 'all areas'}: ${recordFacts(r)}`
}
