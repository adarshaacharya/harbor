import { adReport, type Db, linkReport, ratingsLately, sql, workspaceSettings } from '@harbor/db'
import {
  type AiResults,
  type Channel,
  type DeliveryOutcomes,
  type DeliveryReport,
  type LostReason,
  type ReportData,
  type ReportSummary,
  reportQuery,
} from '@harbor/shared'
import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { z } from 'zod'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

type Range = { from: Date; to: Date }

type ChatRow = {
  channel: Channel | null
  conversations: number
  ai_alone: number
  unanswered: number
  first_reply: number | null
  ai_first_reply: number | null
  team_first_reply: number | null
}
type OrderRow = { channel: Channel | null; orders: number; sales: number; ai_orders: number }

// Broadcast messages are sent by a teammate but are not replies to anyone.
const notBroadcast = sql`not exists (select 1 from broadcast_recipients br where br.message_id = r.id)`
const reply = sql`r.conversation_id = t.conversation_id and r.direction = 'outbound' and not r.is_private
  and r.created_at >= t.t0`

/**
 * One row per chat a customer wrote in during the range. t0 is their first message in the range; the
 * first reply after it (AI or teammate) gives the reply time, and "AI alone" means no teammate replied.
 */
const chats = ({ from, to }: Range) => sql`
  with turns as (
    select m.conversation_id, i.channel, min(m.created_at) as t0
    from messages m
    join conversations c on c.id = m.conversation_id
    join inboxes i on i.id = c.inbox_id
    where m.direction = 'inbound' and m.created_at >= ${from} and m.created_at < ${to}
    group by m.conversation_id, i.channel
  )
  select t.*, fr.created_at as first_at, fr.sender_type as first_by,
    tr.created_at as team_at, tr.sender_user_id as team_user,
    exists (select 1 from messages r where ${reply} and r.sender_type = 'ai') as ai_replied
  from turns t
  left join lateral (
    select r.created_at, r.sender_type from messages r
    where ${reply} and r.sender_type in ('ai', 'user') and ${notBroadcast}
    order by r.created_at limit 1
  ) fr on true
  left join lateral (
    select r.created_at, r.sender_user_id from messages r
    where ${reply} and r.sender_type = 'user' and ${notBroadcast}
    order by r.created_at limit 1
  ) tr on true`

const median = (expr: ReturnType<typeof sql>, where: ReturnType<typeof sql>) =>
  sql`(percentile_cont(0.5) within group (order by extract(epoch from ${expr})) filter (where ${where}))::float`

const chatStats = (range: Range) => sql`
  select channel,
    count(*)::int as conversations,
    (count(*) filter (where ai_replied and team_at is null))::int as ai_alone,
    (count(*) filter (where first_at is null))::int as unanswered,
    ${median(sql`first_at - t0`, sql`first_at is not null`)} as first_reply,
    ${median(sql`first_at - t0`, sql`first_by = 'ai'`)} as ai_first_reply,
    ${median(sql`team_at - t0`, sql`team_at is not null`)} as team_first_reply
  from (${chats(range)}) x
  group by grouping sets ((channel), ())`

// Orders made by hand (no chat) only count toward the totals row.
const orderStats = ({ from, to }: Range) => sql`
  select i.channel,
    count(*)::int as orders,
    coalesce(sum(o.total), 0)::float as sales,
    (count(*) filter (where o.created_by = 'ai'))::int as ai_orders
  from orders o
  left join conversations c on c.id = o.conversation_id
  left join inboxes i on i.id = c.inbox_id
  where o.status <> 'cancelled' and o.created_at >= ${from} and o.created_at < ${to}
  group by grouping sets ((i.channel), ())`

const totals = (rows: ChatRow[]) => rows.find((r) => r.channel === null)
const orderTotals = (rows: OrderRow[]) => rows.find((r) => r.channel === null)

function summary(chatRows: ChatRow[], orderRows: OrderRow[]): ReportSummary {
  const c = totals(chatRows)
  const o = orderTotals(orderRows)
  return {
    conversations: c?.conversations ?? 0,
    aiAlone: c?.ai_alone ?? 0,
    unanswered: c?.unanswered ?? 0,
    firstReply: c?.first_reply ?? null,
    aiFirstReply: c?.ai_first_reply ?? null,
    teamFirstReply: c?.team_first_reply ?? null,
    orders: o?.orders ?? 0,
    sales: o?.sales ?? 0,
    aiOrders: o?.ai_orders ?? 0,
  }
}

/** How the orders sent since `from` ended: arrived, came back or still on the way; cash on delivery against paid first. */
async function deliveryStats(db: Db, from: Date): Promise<DeliveryReport> {
  const sent = sql`select * from orders where status = 'fulfilled' and fulfilled_at >= ${from}`
  const outcomes = (by: ReturnType<typeof sql>, limit: number) => sql`
    select coalesce(nullif(trim(${by}), ''), 'Not set') as name,
      count(*) filter (where delivered_at is not null or returned_at is not null)::int as settled,
      count(*) filter (where returned_at is not null)::int as returned
    from (${sent}) o group by 1 having count(*) filter (where delivered_at is not null or returned_at is not null) > 0
    order by 3 desc, 2 desc limit ${limit}`
  const [totals, couriers, cities] = await Promise.all([
    db.execute<Omit<DeliveryReport, 'couriers' | 'cities'>>(sql`
      select count(*)::int as sent,
        count(*) filter (where pays_on_delivery)::int as "codSent",
        count(*) filter (where delivered_at is null and returned_at is null)::int as "onTheWay",
        count(*) filter (where pays_on_delivery and (delivered_at is not null or returned_at is not null))::int as "codSettled",
        count(*) filter (where pays_on_delivery and returned_at is not null)::int as "codReturned",
        count(*) filter (where pays_on_delivery and customer_confirmed_at is not null
          and (delivered_at is not null or returned_at is not null))::int as "confirmedSettled",
        count(*) filter (where pays_on_delivery and customer_confirmed_at is not null
          and returned_at is not null)::int as "confirmedReturned",
        count(*) filter (where pays_on_delivery = false and (delivered_at is not null or returned_at is not null))::int
          as "prepaidSettled",
        count(*) filter (where pays_on_delivery = false and returned_at is not null)::int as "prepaidReturned",
        coalesce(sum(delivery_fee) filter (where returned_at is not null), 0)::float as lost
      from (${sent}) o`),
    db.execute<DeliveryOutcomes>(outcomes(sql`courier`, 6)),
    db.execute<DeliveryOutcomes>(outcomes(sql`city`, 6)),
  ])
  const t = totals.rows[0]
  if (!t) throw new Error('delivery totals query returned nothing')
  return { ...t, couriers: couriers.rows, cities: cities.rows }
}

/**
 * The website chat's last 30 days, while it counts visits: visitors, how many chatted (wrote at least once), and of
 * each group how many bought (a purchase linked to them) and had something in their cart (Shopify). Null before any.
 */
async function websiteNumbers(db: Db): Promise<AiResults['website']> {
  const { rows } = await db.execute<{
    visitors: number
    chatted: number
    bought_chatted: number
    bought_not: number
    cart_chatted: number
    cart_not: number
    carts: boolean
  }>(sql`
    with v as (
      select visitor_id, bool_or(cart) as cart,
        exists (select 1 from contact_identities ci where ci.channel = 'widget' and ci.external_id = site_visits.visitor_id) as chatted
      from site_visits where day > (now() - interval '30 days')::date group by visitor_id
    ), b as (select distinct visitor_id from site_purchases where created_at > now() - interval '30 days')
    select count(*)::int as visitors,
      (count(*) filter (where chatted))::int as chatted,
      (count(*) filter (where chatted and visitor_id in (select visitor_id from b)))::int as bought_chatted,
      (count(*) filter (where not chatted and visitor_id in (select visitor_id from b)))::int as bought_not,
      (count(*) filter (where chatted and cart))::int as cart_chatted,
      (count(*) filter (where not chatted and cart))::int as cart_not,
      bool_or(cart) as carts
    from v`)
  const w = rows[0]
  if (!w?.visitors) return null
  return {
    visitors: w.visitors,
    chatted: w.chatted,
    boughtChatted: w.bought_chatted,
    boughtNot: w.bought_not,
    cartChatted: w.carts ? w.cart_chatted : null,
    cartNot: w.carts ? w.cart_not : null,
  }
}

export function reportRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()

  // "Was this helpful?" on or off for the shop.
  app.get('/ai/ask-rating', can('read', 'Report'), async (c) => {
    const [row] = await db.select({ ask: workspaceSettings.askRating }).from(workspaceSettings)
    return c.json({ ask: row?.ask ?? true })
  })
  app.put(
    '/ai/ask-rating',
    can('update', 'Workspace'),
    zValidator('json', z.object({ ask: z.boolean() })),
    async (c) => {
      const { ask } = c.req.valid('json')
      await db
        .insert(workspaceSettings)
        .values({ askRating: ask })
        .onConflictDoUpdate({ target: workspaceSettings.shopId, set: { askRating: ask } })
      return c.json({ ask })
    },
  )

  // AI results: six months of what the AI did on its own, from the shop's own data.
  app.get('/ai', can('read', 'Report'), async (c) => {
    const [months, asks, shop, lost] = await Promise.all([
      db.execute<{
        month: string
        chats: number
        handed: number
        orders: number
        sales: number
        shoppers: number
        bought: number
        kept: number
        checked: number
        flagged: number
      }>(sql`
        with m as (
          select generate_series(date_trunc('month', now()) - interval '5 months', date_trunc('month', now()), interval '1 month') as start
        )
        select to_char(m.start, 'YYYY-MM-DD') as month,
          (select count(distinct a.conversation_id)::int from ai_activity a where a.kind in ('replied', 'nudged')
            and a.created_at >= m.start and a.created_at < m.start + interval '1 month') as chats,
          (select count(distinct a.conversation_id)::int from ai_activity a where a.kind = 'handed_over'
            and a.created_at >= m.start and a.created_at < m.start + interval '1 month') as handed,
          (select count(*)::int from orders o where o.created_by = 'ai' and o.status <> 'cancelled'
            and o.created_at >= m.start and o.created_at < m.start + interval '1 month') as orders,
          (select coalesce(sum(o.total), 0)::float from orders o where o.created_by = 'ai' and o.status <> 'cancelled'
            and o.created_at >= m.start and o.created_at < m.start + interval '1 month') as sales,
          (select count(*)::int from chat_results r where r.result in ('sold', 'lost')
            and r.ended_at >= m.start and r.ended_at < m.start + interval '1 month') as shoppers,
          (select count(*)::int from chat_results r where r.result = 'sold'
            and r.ended_at >= m.start and r.ended_at < m.start + interval '1 month') as bought,
          (select coalesce(sum(r.sales - r.returned), 0)::float from chat_results r where r.result = 'sold'
            and r.ended_at >= m.start and r.ended_at < m.start + interval '1 month') as kept,
          (select count(*)::int from chat_reviews r where r.signals <> '{}'::jsonb
            and r.created_at >= m.start and r.created_at < m.start + interval '1 month') as checked,
          (select count(*)::int from chat_reviews r where r.signals <> '{}'::jsonb and r.flagged
            and r.created_at >= m.start and r.created_at < m.start + interval '1 month') as flagged
        from m order by m.start`),
      db.execute<{ title: string; chats: number; quote: string | null }>(sql`
        select title, sum(chats)::int as chats,
          (array_agg(quotes->0->>'text' order by day desc) filter (where jsonb_array_length(quotes) > 0))[1] as quote
        from customer_themes where day > (now() - interval '30 days')::date
        group by title order by 2 desc limit 6`),
      db.select({ currency: workspaceSettings.currency }).from(workspaceSettings),
      db.execute<{ reason: LostReason; chats: number; note: string | null }>(sql`
        select lost_reason as reason, count(*)::int as chats,
          (array_agg(lost_note order by ended_at desc) filter (where lost_note is not null))[1] as note
        from chat_results where result = 'lost' and lost_reason is not null and ended_at > now() - interval '30 days'
        group by lost_reason order by 2 desc limit 5`),
    ])
    const all = asks.rows.reduce((n, a) => n + a.chats, 0)
    return c.json({
      currency: shop[0]?.currency ?? 'USD',
      months: months.rows.map((m) => ({
        month: m.month,
        chats: m.chats,
        handed: Math.min(m.handed, m.chats),
        orders: m.orders,
        sales: m.sales,
        shoppers: m.shoppers,
        bought: m.bought,
        kept: m.kept,
        checked: m.checked,
        flagged: m.flagged,
      })),
      asks: asks.rows.map((a) => ({ title: a.title, share: all ? a.chats / all : 0, quote: a.quote })),
      lost: lost.rows,
      rated: await ratingsLately(db),
      website: await websiteNumbers(db),
    } satisfies AiResults)
  })

  app.get('/', can('read', 'Report'), zValidator('query', reportQuery), async (c) => {
    const { days, tz } = c.req.valid('query')
    const local = sql`date_trunc('day', now() at time zone ${tz})`
    const bounds = await db.execute<{ from: Date; prev_from: Date; dates: string[] }>(sql`
      select (${local} - make_interval(days => ${days - 1})) at time zone ${tz} as from,
        (${local} - make_interval(days => ${2 * days - 1})) at time zone ${tz} as prev_from,
        array(select to_char(d, 'YYYY-MM-DD') from generate_series(${local} - make_interval(days => ${days - 1}),
          ${local}, interval '1 day') d) as dates`)
    const b = bounds.rows[0]
    if (!b) throw new Error('report bounds query returned nothing')
    const current = { from: new Date(b.from), to: new Date(Date.now() + 60_000) }
    const previous = { from: new Date(b.prev_from), to: current.from }
    const day = (column: ReturnType<typeof sql>) => sql`to_char(${column} at time zone ${tz}, 'YYYY-MM-DD')`

    const [
      chatRows,
      prevChatRows,
      orderRows,
      prevOrderRows,
      chatDays,
      orderDays,
      team,
      hours,
      [workspace],
      deliveries,
      links,
      ads,
    ] = await Promise.all([
      db.execute<ChatRow>(chatStats(current)),
      db.execute<ChatRow>(chatStats(previous)),
      db.execute<OrderRow>(orderStats(current)),
      db.execute<OrderRow>(orderStats(previous)),
      db.execute<{ date: string; channel: Channel; n: number }>(sql`
          select ${day(sql`t0`)} as date, channel, count(*)::int as n
          from (${chats(current)}) x group by 1, 2`),
      db.execute<{ date: string; orders: number; sales: number }>(sql`
          select ${day(sql`created_at`)} as date, count(*)::int as orders, coalesce(sum(total), 0)::float as sales
          from orders where status <> 'cancelled' and created_at >= ${current.from} group by 1`),
      db.execute<ReportData['team'][number] & { first_reply: number | null }>(sql`
          with sent as (
            select r.sender_user_id as user_id, count(*)::int as replies,
              count(distinct r.conversation_id)::int as conversations
            from messages r
            where r.sender_type = 'user' and r.direction = 'outbound' and not r.is_private
              and r.created_at >= ${current.from} and ${notBroadcast}
            group by r.sender_user_id
          ), firsts as (
            select team_user as user_id, ${median(sql`team_at - t0`, sql`true`)} as first_reply
            from (${chats(current)}) x where team_user is not null group by team_user
          )
          select u.id as "userId", u.name, u.image, s.replies, s.conversations, f.first_reply
          from sent s join users u on u.id = s.user_id left join firsts f on f.user_id = s.user_id
          order by s.replies desc`),
      db.execute<{ dow: number; hour: number; n: number }>(sql`
          select extract(isodow from created_at at time zone ${tz})::int as dow,
            extract(hour from created_at at time zone ${tz})::int as hour, count(*)::int as n
          from messages where direction = 'inbound' and created_at >= ${current.from} group by 1, 2`),
      db.select({ currency: workspaceSettings.currency }).from(workspaceSettings),
      deliveryStats(db, current.from),
      linkReport(db, current.from),
      adReport(db, current.from),
    ])

    const daily = new Map<string, ReportData['daily'][number]>(
      b.dates.map((date) => [date, { date, channels: {}, orders: 0, sales: 0 }]),
    )
    for (const row of chatDays.rows) {
      const entry = daily.get(row.date)
      if (entry) entry.channels[row.channel] = row.n
    }
    for (const row of orderDays.rows) {
      const entry = daily.get(row.date)
      if (entry) Object.assign(entry, { orders: row.orders, sales: row.sales })
    }

    const channelOrders = new Map(orderRows.rows.filter((r) => r.channel).map((r) => [r.channel, r]))
    const channels = chatRows.rows
      .filter((r) => r.channel)
      .map((r) => ({
        channel: r.channel as Channel,
        conversations: r.conversations,
        aiAlone: r.ai_alone,
        firstReply: r.first_reply,
        orders: channelOrders.get(r.channel)?.orders ?? 0,
        sales: channelOrders.get(r.channel)?.sales ?? 0,
      }))
    // A channel can have orders in the range without new customer messages.
    for (const [channel, r] of channelOrders) {
      if (channel && !channels.some((x) => x.channel === channel)) {
        channels.push({ channel, conversations: 0, aiAlone: 0, firstReply: null, orders: r.orders, sales: r.sales })
      }
    }
    channels.sort((a, b) => b.conversations - a.conversations || b.sales - a.sales)

    const grid = Array.from({ length: 7 }, () => Array<number>(24).fill(0))
    for (const { dow, hour, n } of hours.rows) {
      const row = grid[dow - 1]
      if (row) row[hour] = n
    }

    return c.json({
      days,
      currency: workspace?.currency ?? 'USD',
      current: summary(chatRows.rows, orderRows.rows),
      previous: summary(prevChatRows.rows, prevOrderRows.rows),
      daily: [...daily.values()],
      channels,
      team: team.rows.map(({ first_reply, ...member }) => ({ ...member, firstReply: first_reply })),
      hours: grid,
      deliveries,
      links,
      ads,
    } satisfies ReportData)
  })

  return app
}
