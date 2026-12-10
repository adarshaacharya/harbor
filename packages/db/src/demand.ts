import type { CustomerThemes, UnmetDemand } from '@harbor/shared'
import { desc, sql } from 'drizzle-orm'
import type { Db } from './index.ts'
import { customerThemes, missedSearches } from './schema.ts'

/** How many of the most asked-for missing things Today lists. */
const NOT_FOUND = 5

/** Records a product search that found nothing; the same query in the same chat counts once a day. */
export async function noteMissedSearch(db: Db, query: string, conversationId?: string) {
  const q = query.trim().toLowerCase().slice(0, 200)
  if (!q) return
  await db.execute(sql`
    insert into missed_searches (query, conversation_id)
    select ${q}, ${conversationId ?? null}
    where not exists (select 1 from missed_searches where query = ${q}
      and conversation_id is not distinct from ${conversationId ?? null} and created_at > now() - interval '1 day')`)
}

/** How many chats with no checkout link each reason line lists, at most. */
const REASONS = 5

/**
 * Unmet demand over the last `days`: chats where a customer was ready to buy (the Decisions model's buying level on
 * their message), how many of those got a checkout link or an order, and why the rest didn't, from what the shop
 * already knows: a restock wait (sold out), the AI handing the chat over (its reason), or nothing recorded.
 */
export async function unmetDemand(db: Db, days = 7): Promise<UnmetDemand> {
  const { rows } = await db.execute<{
    asked: number
    linked: number
    reasons: { reason: string | null; chats: number }[]
  }>(sql`
    with ready as (
      select m.conversation_id as id, min(m.created_at) as at
      from messages m
      where m.direction = 'inbound' and m.checks->>'buying' = 'ready'
        and m.created_at > now() - make_interval(days => ${days})
      group by m.conversation_id
    ),
    linked as (
      select r.id from ready r
      where exists (select 1 from ai_activity a where a.conversation_id = r.id
          and a.kind in ('payment_link', 'order_placed') and a.created_at >= r.at)
        or exists (select 1 from orders o where o.conversation_id = r.id and o.created_at >= r.at)
    ),
    missed as (
      select r.id,
        coalesce(
          (select p.name || case when v.label = 'Default' then '' else ' (' || v.label || ')' end || ' · sold out'
             from goals g join product_variants v on v.id = g.variant_id join products p on p.id = v.product_id
             where g.conversation_id = r.id and g.created_at >= r.at order by g.created_at limit 1),
          (select coalesce(a.data->>'reason', a.summary) from ai_activity a
             where a.conversation_id = r.id and a.kind = 'handed_over' and a.created_at >= r.at
             order by a.created_at limit 1)
        ) as reason
      from ready r where r.id not in (select id from linked)
    )
    select (select count(*) from ready)::int as asked, (select count(*) from linked)::int as linked,
      coalesce((select json_agg(x order by x.chats desc)
        from (select reason, count(*)::int as chats from missed group by reason) x), '[]') as reasons`)
  const notFound = await db.execute<{ query: string; times: number }>(sql`
    select query, count(*)::int as times from ${missedSearches}
    where created_at > now() - make_interval(days => ${days})
    group by query order by times desc, max(created_at) desc limit ${NOT_FOUND}`)
  const row = rows[0]
  const all = row?.reasons ?? []
  const reasons = all.filter((r) => r.reason).slice(0, REASONS)
  const unexplained = all.filter((r) => !r.reason).reduce((n, r) => n + r.chats, 0)
  return {
    days,
    asked: row?.asked ?? 0,
    linked: row?.linked ?? 0,
    notFound: notFound.rows,
    reasons: [
      ...reasons.map((r) => ({ reason: r.reason as string, chats: r.chats })),
      ...(unexplained ? [{ reason: 'No reason noted', chats: unexplained }] : []),
    ],
  }
}

/** The latest night's grouped topics, biggest first; null until there's been one. */
export async function latestThemes(db: Db): Promise<CustomerThemes | null> {
  const rows = await db
    .select()
    .from(customerThemes)
    .where(sql`${customerThemes.day} = (select max(day) from customer_themes)`)
    .orderBy(desc(customerThemes.chats))
  const day = rows[0]?.day
  return day ? { day, items: rows.map((r) => ({ title: r.title, chats: r.chats, quotes: r.quotes })) } : null
}

/** Words that don't name a topic, skipped at the start of a title and dropped from the end of a merged one. */
const FILLER = new Set(
  'a an the and or of for to in on with about from by more than other general specific question questions asking request requests'.split(
    ' ',
  ),
)
const words = (title: string) => title.split(/[^\p{L}\p{N}]+/u).filter(Boolean)
/** A word compared without case or a plural "s", so "Payments" and "payment" match. */
const stem = (word: string) => {
  const w = word.toLowerCase()
  return w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w
}
const headless = (title: string) => {
  const all = words(title)
  const start = all.findIndex((w) => !FILLER.has(w.toLowerCase()))
  return start < 0 ? [] : all.slice(start)
}

/**
 * Topics merged by what they're about. The nightly grouping names each day's topics afresh, so one subject comes back
 * as "Payment", "Payment/checkout" and "Payment and pricing"; titles that start with the same word (case, slashes,
 * plurals and filler like "Specific" aside) are one topic, named by the words they share.
 */
export function mergeTopics(rows: { title: string; chats: number }[]) {
  const groups = new Map<string, { title: string; chats: number }[]>()
  for (const row of rows) {
    const head = headless(row.title)[0]
    const key = head ? stem(head) : row.title.trim().toLowerCase()
    groups.set(key, [...(groups.get(key) ?? []), row])
  }
  return [...groups.values()]
    .map((group) => {
      const sorted = [...group].sort((a, b) => b.chats - a.chats)
      const biggest = sorted[0]?.title.trim() ?? ''
      const chats = group.reduce((n, r) => n + r.chats, 0)
      if (new Set(group.map((r) => headless(r.title).map(stem).join(' '))).size === 1) return { title: biggest, chats }
      const lists = group.map((r) => headless(r.title))
      const first = headless(biggest)
      let shared = 0
      const sameAt = (i: number) => lists.every((l) => stem(l[i] ?? '\0') === stem(first[i] ?? ''))
      while (shared < first.length && sameAt(shared)) shared++
      while (shared > 1 && FILLER.has(first[shared - 1]?.toLowerCase() ?? '')) shared--
      const name = first.slice(0, Math.max(1, shared)).join(' ')
      return { title: name.charAt(0).toUpperCase() + name.slice(1), chats }
    })
    .sort((a, b) => b.chats - a.chats || a.title.localeCompare(b.title))
}

/** What customers asked about over the last `days`, merged into topics, biggest first, each with its share of chats. */
export async function recentTopics(db: Db, days = 30) {
  const { rows } = await db.execute<{ title: string; chats: number }>(sql`
    select title, sum(chats)::int as chats from customer_themes
    where day > (now() - make_interval(days => ${days}))::date group by title`)
  const merged = mergeTopics(rows)
  const all = merged.reduce((n, t) => n + t.chats, 0)
  return merged.map((t) => ({ ...t, share: all ? t.chats / all : 0 }))
}
