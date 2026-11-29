import { and, eq, gt, isNull, or, type SQL, sql } from 'drizzle-orm'
import type { Db } from './index.ts'
import { getWorkspace } from './routing.ts'
import { knowledgeSources, playbooks } from './schema.ts'

/**
 * End dates on knowledge and skills ("Dashain sale until 5 Dec"). The owner picks a day in the shop's timezone; it's
 * kept as the moment the day after starts there, so the entry still applies all of its last day. Past that moment the
 * AI no longer reads it: every read for the AI (and the public help page) goes through the predicates here, so the
 * model is never asked to judge whether a dated text is still true.
 */

/** On and not ended: what the AI may read. */
export const knowledgeInForce: SQL = and(
  eq(knowledgeSources.enabled, true),
  or(isNull(knowledgeSources.endsAt), gt(knowledgeSources.endsAt, sql`now()`)),
) as SQL

export const skillInForce: SQL = and(
  eq(playbooks.enabled, true),
  or(isNull(playbooks.endsAt), gt(playbooks.endsAt, sql`now()`)),
) as SQL

/** The same for raw SQL, on a table aliased `alias` (or unaliased). */
export const inForceSql = (alias?: string) => {
  const col = (c: string) => sql.raw(alias ? `${alias}.${c}` : c)
  return sql`(${col('enabled')} and (${col('ends_at')} is null or ${col('ends_at')} > now()))`
}

/** The moment an "until" day (YYYY-MM-DD, the shop's own) stops applying: the next day's start in its timezone. */
export async function endsAtFor(db: Db, endsOn: string | null): Promise<Date | null> {
  if (!endsOn) return null
  const { timezone } = await getWorkspace(db)
  const { rows } = await db.execute<{ ends: string }>(
    sql`select ((${endsOn}::date + 1)::timestamp at time zone ${timezone})::text as ends`,
  )
  return new Date(rows[0]?.ends ?? `${endsOn}T23:59:59Z`)
}

/** The "until" day an end stands for (its last day, in the shop's timezone), and whether it's over. */
export function endsOnOf(endsAt: Date | null, timezone: string): { endsOn: string | null; ended: boolean } {
  if (!endsAt) return { endsOn: null, ended: false }
  // en-CA writes dates as YYYY-MM-DD.
  const endsOn = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(endsAt.getTime() - 1))
  return { endsOn, ended: endsAt.getTime() <= Date.now() }
}
