import { type TargetBody, type TargetItem, type TargetPlan, WINBACK_DAYS } from '@harbor/shared'
import { desc, eq, sql } from 'drizzle-orm'
import type { Db } from './index.ts'
import { getWorkspace } from './routing.ts'
import { targets } from './schema.ts'

type Row = typeof targets.$inferSelect
const DAY = 24 * 60 * 60 * 1000

/** How far a target got, counted from orders that weren't cancelled, placed between its start and end. */
async function progress(db: Db, t: Row, currency: string) {
  const until = new Date(Math.min(Date.now(), t.endsAt.getTime()))
  const window = sql`o.status <> 'cancelled' and o.created_at >= ${t.startsAt} and o.created_at < ${until}`
  const query =
    t.measure === 'sales'
      ? sql`select coalesce(sum(o.total), 0)::float as n from orders o where ${window} and o.currency = ${currency}`
      : t.measure === 'orders'
        ? sql`select count(*)::float as n from orders o where ${window}`
        : // Customers whose first order in the window came after a gap of WINBACK_DAYS or more since the one before.
          sql`select count(distinct o.contact_id)::float as n from orders o where ${window} and exists (
              select 1 from orders p where p.contact_id = o.contact_id and p.status <> 'cancelled'
                and p.created_at < ${t.startsAt}
                and p.created_at < o.created_at - make_interval(days => ${WINBACK_DAYS}))
              and not exists (
              select 1 from orders r where r.contact_id = o.contact_id and r.status <> 'cancelled'
                and r.created_at < ${t.startsAt}
                and r.created_at >= o.created_at - make_interval(days => ${WINBACK_DAYS}))`
  const { rows } = await db.execute<{ n: number }>(query)
  return rows[0]?.n ?? 0
}

function toItem(t: Row, done: number, currency: string): TargetItem {
  const now = Date.now()
  const span = Math.max(DAY, t.endsAt.getTime() - t.startsAt.getTime())
  const elapsed = Math.min(1, Math.max(0, (now - t.startsAt.getTime()) / span))
  const expected = Math.round(t.goal * elapsed * 100) / 100
  const over = now >= t.endsAt.getTime()
  const state: TargetItem['state'] = t.stoppedAt
    ? 'stopped'
    : done >= t.goal
      ? 'hit'
      : over
        ? 'missed'
        : done >= expected * 0.9
          ? 'on-track'
          : 'behind'
  return {
    id: t.id,
    name: t.name,
    measure: t.measure,
    goal: t.goal,
    currency,
    done,
    expected,
    startsAt: t.startsAt.toISOString(),
    endsAt: t.endsAt.toISOString(),
    daysLeft: Math.max(0, Math.ceil((t.endsAt.getTime() - now) / DAY)),
    state,
    plan: t.plan ?? null,
  }
}

/** The shop's targets, running ones first, each with its progress. */
export async function listTargets(db: Db): Promise<TargetItem[]> {
  const { currency } = await getWorkspace(db)
  const rows = await db.select().from(targets).orderBy(desc(targets.endsAt))
  const items = await Promise.all(rows.map(async (t) => toItem(t, await progress(db, t, currency), currency)))
  const running = (i: TargetItem) => i.state === 'on-track' || i.state === 'behind'
  return items.sort((a, b) => Number(running(b)) - Number(running(a)))
}

export async function getTarget(db: Db, id: string) {
  const { currency } = await getWorkspace(db)
  const [t] = await db.select().from(targets).where(eq(targets.id, id))
  return t ? toItem(t, await progress(db, t, currency), currency) : undefined
}

/** A new target from today to the end of its last day, in the shop's time zone. */
export async function createTarget(db: Db, body: TargetBody) {
  const { timezone } = await getWorkspace(db)
  const { rows } = await db.execute<{ ends: string }>(
    sql`select ((${body.endsOn}::date + 1)::timestamp at time zone ${timezone})::text as ends`,
  )
  const ends = new Date(rows[0]?.ends ?? `${body.endsOn}T23:59:59Z`)
  if (ends.getTime() <= Date.now()) throw new TargetError('Pick a day from today on')
  const [made] = await db
    .insert(targets)
    .values({ name: body.name.trim(), measure: body.measure, goal: body.goal, endsAt: ends })
    .returning()
  return made
}

export async function stopTarget(db: Db, id: string) {
  await db.update(targets).set({ stoppedAt: new Date() }).where(eq(targets.id, id))
}

/**
 * What the planner gets to work from, all counted here: the shop's pace over the last 60 days, its customers by how
 * recently they bought (only those broadcasts may reach), best sellers that are in stock, and codes that are on.
 */
export async function targetFacts(db: Db, id: string) {
  const target = await getTarget(db, id)
  if (!target) return undefined
  const { rows } = await db.execute<{
    orders_60: number
    sales_60: number
    buyers: number
    lapsed: number
    reachable: number
  }>(sql`
    select
      (select count(*)::int from orders where status <> 'cancelled' and created_at > now() - interval '60 days') as orders_60,
      (select coalesce(sum(total), 0)::float from orders where status <> 'cancelled' and created_at > now() - interval '60 days') as sales_60,
      (select count(distinct contact_id)::int from orders where status <> 'cancelled') as buyers,
      (select count(*)::int from (select contact_id from orders where status <> 'cancelled' group by contact_id
        having max(created_at) < now() - make_interval(days => ${WINBACK_DAYS})) l) as lapsed,
      (select count(*)::int from contacts where opted_out_at is null and blocked_at is null
        and exists (select 1 from orders o where o.contact_id = contacts.id and o.status <> 'cancelled')) as reachable`)
  const { rows: sellers } = await db.execute<{ name: string; sold: number; stock: number }>(sql`
    select p.name, sum(i.quantity)::int as sold, (select coalesce(sum(v.stock), 0)::int from product_variants v where v.product_id = p.id) as stock
    from order_items i join orders o on o.id = i.order_id join product_variants pv on pv.id = i.variant_id
    join products p on p.id = pv.product_id
    where o.status <> 'cancelled' and o.created_at > now() - interval '60 days' and p.active
    group by p.id, p.name order by sold desc limit 8`)
  const { rows: codes } = await db.execute<{ code: string; kind: string; value: number }>(sql`
    select code, kind, value::float from discount_codes where enabled and (ends_at is null or ends_at > now())
      and contact_id is null and referrer_id is null limit 10`)
  return {
    target,
    pace: { ordersLast60Days: rows[0]?.orders_60 ?? 0, salesLast60Days: rows[0]?.sales_60 ?? 0 },
    customers: {
      everBought: rows[0]?.buyers ?? 0,
      lapsed90Days: rows[0]?.lapsed ?? 0,
      reachableByBroadcast: rows[0]?.reachable ?? 0,
    },
    bestSellersInStock: sellers.filter((s) => s.stock > 0),
    codesOn: codes,
  }
}

/** Keeps the agent's plan on the target, its shares scaled so they add up to the goal. */
export async function saveTargetPlan(db: Db, id: string, parts: TargetPlan['parts']) {
  const [t] = await db.select({ goal: targets.goal }).from(targets).where(eq(targets.id, id))
  if (!t) return
  const total = parts.reduce((n, p) => n + Math.max(0, p.share), 0) || 1
  const scaled = parts.map((p) => ({ ...p, share: Math.round((Math.max(0, p.share) / total) * t.goal) }))
  await db
    .update(targets)
    .set({ plan: { parts: scaled, madeAt: new Date().toISOString() } })
    .where(eq(targets.id, id))
}

export async function deleteTarget(db: Db, id: string) {
  await db.delete(targets).where(eq(targets.id, id))
}

export class TargetError extends Error {}
