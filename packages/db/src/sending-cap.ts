import { sql } from 'drizzle-orm'
import type { Db } from './index.ts'
import { getWorkspace } from './routing.ts'

/** The window the shop's sending cap counts over. */
export const SENDING_CAP_DAYS = 7

/**
 * Messages the shop started to a customer in the last 7 days that count toward its cap: broadcasts, and follow-ups
 * that aren't about one of their orders or bookings (those are service, not marketing). Replies never count.
 */
export async function startedMessages(db: Db, contactId: string) {
  const { rows } = await db.execute<{ n: number }>(sql`
    select (
      (select count(*) from broadcast_recipients r join messages m on m.id = r.message_id
        where r.contact_id = ${contactId} and m.created_at > now() - make_interval(days => ${SENDING_CAP_DAYS}))
      + (select count(*) from goal_events e join goals g on g.id = e.goal_id
        where g.contact_id = ${contactId} and g.order_id is null and g.booking_id is null and e.kind = 'messaged'
          and e.created_at > now() - make_interval(days => ${SENDING_CAP_DAYS}))
    )::int as n`)
  return rows[0]?.n ?? 0
}

/** Whether the shop already reached its cap for this customer this week (never, when the cap is off). */
export async function overSendingCap(db: Db, contactId: string) {
  const { sendingCap } = await getWorkspace(db)
  return sendingCap > 0 && (await startedMessages(db, contactId)) >= sendingCap
}

/** How many of these customers the cap would skip right now (one query, for a broadcast's preview). */
export async function cappedAmong(db: Db, contactIds: string[]) {
  const { sendingCap } = await getWorkspace(db)
  if (sendingCap <= 0 || contactIds.length === 0) return 0
  const { rows } = await db.execute<{ n: number }>(sql`
    with c as (select unnest(${`{${contactIds.join(',')}}`}::uuid[]) as id),
    started as (
      select r.contact_id as id from broadcast_recipients r join messages m on m.id = r.message_id
        where m.created_at > now() - make_interval(days => ${SENDING_CAP_DAYS})
      union all
      select g.contact_id from goal_events e join goals g on g.id = e.goal_id
        where g.order_id is null and g.booking_id is null and e.kind = 'messaged'
          and e.created_at > now() - make_interval(days => ${SENDING_CAP_DAYS})
    )
    select count(*)::int as n from c
    where (select count(*) from started s where s.id = c.id) >= ${sendingCap}`)
  return rows[0]?.n ?? 0
}
