import { type Db, getWorkspace, sql } from '@harbor/db'
import type { InsightsRange, PostChannel, PostInsights } from '@harbor/shared'
import { postAccounts } from './service.ts'

/** Days after a post in which an order of a product it shows counts towards it. */
const SALE_WINDOW_DAYS = 7
/** The hours the best-times grid groups posts into: a block starts at each. */
const HOUR_BLOCKS = [6, 9, 12, 15, 18, 21] as const

const DAY = 86_400_000
const iso = (d: Date) => d.toISOString().slice(0, 10)
const addDays = (day: string, n: number) => iso(new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY))

/** The period and the one before it, as the shop's own calendar days (inclusive). */
function periods(range: InsightsRange, today: string) {
  if (range === 'month') {
    const from = `${today.slice(0, 8)}01`
    const length = Math.round((Date.parse(today) - Date.parse(from)) / DAY) + 1
    const prevFrom = iso(new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 2, 1)))
    return { from, to: today, prevFrom, prevTo: addDays(prevFrom, length - 1) }
  }
  const length = range === '7d' ? 7 : 30
  const from = addDays(today, -(length - 1))
  return { from, to: today, prevFrom: addDays(from, -length), prevTo: addDays(from, -1) }
}

const num = (v: unknown) => Number(v ?? 0)

/**
 * Insights for the Posts page, in the shop's own days: totals against the period before, likes per day for both,
 * followers, top posts, each account, the hours posts did best at, and orders of posted products. Likes and the rest
 * are the day-to-day gains of the running totals in post_days; followers come from post_account_days.
 */
export async function postInsights(db: Db, range: InsightsRange): Promise<PostInsights> {
  const { timezone, currency } = await getWorkspace(db)
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(new Date())
  const p = periods(range, today)
  const tz = timezone

  // Each day's gain per post and account: a running total minus the day before (the first day counts whole).
  const gains = sql`
    select post_id, account_id, channel, day,
      likes - coalesce(lag(likes) over w, 0) as likes,
      comments - coalesce(lag(comments) over w, 0) as comments,
      coalesce(views, 0) - coalesce(lag(views) over w, 0) as views
    from post_days window w as (partition by post_id, account_id order by day)`

  const [totals, perDay, followerRows, top, accountsRows, timesRows, sales, posted, perAccount] = await Promise.all([
    db.execute<{ prev: boolean; likes: string; comments: string; views: string }>(sql`
      select day < ${p.from}::date as prev, sum(likes) as likes, sum(comments) as comments, sum(views) as views
      from (${gains}) g where day between ${p.prevFrom}::date and ${p.to}::date group by 1`),
    db.execute<{ day: string; likes: string }>(sql`
      select day::text, sum(likes) as likes from (${gains}) g
      where day between ${p.prevFrom}::date and ${p.to}::date group by day`),
    db.execute<{ account_id: string; day: string; followers: number }>(sql`
      select account_id, day::text, followers from post_account_days
      where day <= ${p.to}::date order by day`),
    db.execute<{
      id: string
      caption: string
      image: string | null
      channels: PostChannel[]
      posted_at: string
      likes: string
      comments: string
      sales: string
      orders: string
    }>(sql`
      with latest as (
        select distinct on (post_id, account_id) post_id, likes, comments from post_days
        order by post_id, account_id, day desc
      ), sold as (
        select ps.id, count(distinct o.id) as orders, coalesce(sum(oi.unit_price * oi.quantity), 0) as sales
        from posts ps
        join order_items oi on true
        join product_variants v on v.id = oi.variant_id and v.product_id = any(ps.product_ids)
        join orders o on o.id = oi.order_id and o.status <> 'cancelled'
          and o.created_at >= ps.scheduled_at and o.created_at < ps.scheduled_at + interval '${sql.raw(String(SALE_WINDOW_DAYS))} days'
        where ps.status = 'posted'
        group by ps.id
      )
      select ps.id, ps.caption, ps.images[1] as image,
        array(select distinct r->>'channel' from jsonb_array_elements(ps.results) r where r->>'externalId' is not null) as channels,
        ps.scheduled_at as posted_at,
        coalesce((select sum(likes) from latest l where l.post_id = ps.id), 0) as likes,
        coalesce((select sum(comments) from latest l where l.post_id = ps.id), 0) as comments,
        coalesce(sold.sales, 0) as sales, coalesce(sold.orders, 0) as orders
      from posts ps left join sold on sold.id = ps.id
      where ps.status = 'posted' and (ps.scheduled_at at time zone ${tz})::date between ${p.from}::date and ${p.to}::date`),
    db.execute<{ account_id: string; likes: string; comments: string; views: string }>(sql`
      select g.account_id, sum(g.likes) as likes, sum(g.comments) as comments, sum(g.views) as views
      from (${gains}) g where g.day between ${p.from}::date and ${p.to}::date group by g.account_id`),
    db.execute<{ dow: number; block: number; likes: string; posts: string }>(sql`
      with latest as (
        select distinct on (post_id, account_id) post_id, likes + comments as score from post_days
        order by post_id, account_id, day desc
      )
      select extract(isodow from ps.scheduled_at at time zone ${tz})::int as dow,
        extract(hour from ps.scheduled_at at time zone ${tz})::int as block,
        sum(l.score) as likes, count(distinct ps.id) as posts
      from posts ps join latest l on l.post_id = ps.id
      where ps.status = 'posted' and ps.scheduled_at > now() - interval '60 days'
      group by 1, 2`),
    db.execute<{ prev: boolean; orders: string; sales: string }>(sql`
      select (ps.scheduled_at at time zone ${tz})::date < ${p.from}::date as prev,
        count(distinct o.id) as orders, coalesce(sum(distinct_sales.total), 0) as sales
      from posts ps
      join lateral (
        select o.id from orders o
        join order_items oi on oi.order_id = o.id
        join product_variants v on v.id = oi.variant_id
        where v.product_id = any(ps.product_ids) and o.status <> 'cancelled'
          and o.created_at >= ps.scheduled_at and o.created_at < ps.scheduled_at + interval '${sql.raw(String(SALE_WINDOW_DAYS))} days'
        group by o.id
      ) o on true
      join lateral (
        select sum(oi.unit_price * oi.quantity) as total from order_items oi
        join product_variants v on v.id = oi.variant_id
        where oi.order_id = o.id and v.product_id = any(ps.product_ids)
      ) distinct_sales on true
      where ps.status = 'posted'
        and (ps.scheduled_at at time zone ${tz})::date between ${p.prevFrom}::date and ${p.to}::date
      group by 1`),
    db.execute<{ prev: boolean; posts: string }>(sql`
      select (scheduled_at at time zone ${tz})::date < ${p.from}::date as prev, count(*) as posts from posts
      where status = 'posted' and (scheduled_at at time zone ${tz})::date between ${p.prevFrom}::date and ${p.to}::date
      group by 1`),
    db.execute<{ account_id: string; posts: string }>(sql`
      select r->>'accountId' as account_id, count(*) as posts
      from posts ps, jsonb_array_elements(ps.results) r
      where ps.status = 'posted' and r->>'externalId' is not null
        and (ps.scheduled_at at time zone ${tz})::date between ${p.from}::date and ${p.to}::date
      group by 1`),
  ])

  const pick = <T extends { prev: boolean }>(rows: T[], prev: boolean) => rows.find((r) => r.prev === prev)
  const now = pick(totals.rows, false)
  const before = pick(totals.rows, true)

  // Followers: each account's last count on or before a day; the shop's total is their sum.
  const byAccount = new Map<string, { day: string; followers: number }[]>()
  for (const r of followerRows.rows) {
    const list = byAccount.get(r.account_id) ?? []
    list.push({ day: r.day, followers: r.followers })
    byAccount.set(r.account_id, list)
  }
  const countOn = (accountId: string, day: string) =>
    byAccount
      .get(accountId)
      ?.filter((r) => r.day <= day)
      .at(-1)?.followers
  const days: string[] = []
  for (let d = p.from; d <= p.to; d = addDays(d, 1)) days.push(d)
  const totalOn = (day: string) => [...byAccount.keys()].reduce((sum, id) => sum + (countOn(id, day) ?? 0), 0)
  const startDay = addDays(p.from, -1)

  const likesOn = new Map(perDay.rows.map((r) => [r.day, num(r.likes)]))
  const length = days.length
  const accounts = await postAccounts(db)

  const salesNow = pick(sales.rows, false)
  const salesBefore = pick(sales.rows, true)
  const postsNow = num(pick(posted.rows, false)?.posts)
  const postsBefore = num(pick(posted.rows, true)?.posts)

  return {
    range,
    from: p.from,
    to: p.to,
    previous: { from: p.prevFrom, to: p.prevTo },
    currency,
    totals: {
      posts: { now: postsNow, before: postsBefore },
      followers: { now: totalOn(p.to), before: totalOn(startDay) },
      likes: { now: num(now?.likes), before: num(before?.likes) },
      comments: { now: num(now?.comments), before: num(before?.comments) },
      views: { now: num(now?.views), before: num(before?.views) },
      orders: { now: num(salesNow?.orders), before: num(salesBefore?.orders) },
      sales: { now: num(salesNow?.sales), before: num(salesBefore?.sales) },
    },
    likesPerDay: days.map((day, i) => ({
      day,
      likes: likesOn.get(day) ?? 0,
      before: likesOn.get(addDays(p.prevFrom, i)) ?? 0,
    })),
    followersPerDay: days.map((day) => ({ day, followers: totalOn(day) })),
    topPosts: top.rows
      .map((r) => ({
        id: r.id,
        words: r.caption.split('\n')[0]?.slice(0, 90) ?? '',
        image: r.image,
        channels: r.channels,
        postedAt: new Date(r.posted_at).toISOString(),
        likes: num(r.likes),
        comments: num(r.comments),
        orders: num(r.orders),
        sales: num(r.sales),
      }))
      .slice(0, 50),
    accounts: accounts.map((a) => {
      const row = accountsRows.rows.find((r) => r.account_id === a.accountId)
      const followers = countOn(a.accountId, p.to) ?? null
      const start = countOn(a.accountId, startDay)
      const interactions = num(row?.likes) + num(row?.comments)
      const postsThere = num(perAccount.rows.find((r) => r.account_id === a.accountId)?.posts)
      return {
        accountId: a.accountId,
        channel: a.channel,
        name: a.name,
        problem: a.problem,
        posts: postsThere,
        followers,
        followersGained: followers !== null && start !== undefined ? followers - start : null,
        likes: num(row?.likes),
        comments: num(row?.comments),
        // Likes and comments per post, against followers, as a percentage.
        engagement:
          a.channel !== 'telegram' && followers && postsThere ? (interactions / postsThere / followers) * 100 : null,
      }
    }),
    bestTimes: [1, 2, 3, 4, 5, 6, 7].map((dow) =>
      HOUR_BLOCKS.map((start, i) => {
        const end = HOUR_BLOCKS[i + 1] ?? 24
        const cells = timesRows.rows.filter((r) => r.dow === dow && r.block >= start && r.block < end)
        const postsAt = cells.reduce((s, c) => s + num(c.posts), 0)
        return postsAt ? cells.reduce((s, c) => s + num(c.likes), 0) / postsAt : null
      }),
    ),
    hourBlocks: [...HOUR_BLOCKS],
    saleWindowDays: SALE_WINDOW_DAYS,
    days: length,
  }
}
