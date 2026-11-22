import { type TargetBody, type TargetItem, WINBACK_DAYS } from '@omni/shared'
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

export async function deleteTarget(db: Db, id: string) {
  await db.delete(targets).where(eq(targets.id, id))
}

export class TargetError extends Error {}
