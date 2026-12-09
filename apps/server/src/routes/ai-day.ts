import {
  aiActivity,
  aiLimitCached,
  aiMonthStatus,
  costByTrace,
  type Db,
  eq,
  getAiSettingsCached,
  getWorkspace,
  routineRuns,
  routines,
  shopChanges,
  sql,
  toRoutineRunItem,
} from '@harbor/db'
import {
  type AiActivityData,
  type AiActivityKind,
  type AiDay,
  type AiDayChat,
  type AiDayEvent,
  type AiDayNeed,
  type AiDayRun,
  type AiDayStory,
  type ApprovalKind,
  aiDayQuery,
  type BuyingIntent,
  type Channel,
  HANDOVER_LABELS,
  type HandoverKind,
} from '@harbor/shared'
import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

type Row = {
  id: string
  conversation_id: string | null
  kind: AiActivityKind
  summary: string
  data: AiActivityData
  reviewed_at: Date | null
  created_at: Date
  name: string | null
  channel: Channel | null
}

const person = (name: string | null) => name?.trim() || 'a customer'
const money = (n: number, currency: string) => `${currency} ${Math.round(n).toLocaleString('en-US')}`
const firstLine = (text: string) => {
  const line =
    text
      .split('\n')
      .find((l) => l.trim())
      ?.trim() ?? ''
  return line.length > 60 ? `${line.slice(0, 59).trimEnd()}…` : line || 'Photo post'
}

/** Held actions that move money: they always ask the owner, however often they were approved. */
const MONEY_KINDS: ApprovalKind[] = ['payment_link', 'payment_check', 'refund']

const ORDER_WORDS: Record<string, { title: string; status: string; tone: AiDayEvent['tone'] }> = {
  placed: { title: 'New order', status: 'Placed', tone: 'plain' },
  confirmed: { title: 'Confirmed', status: 'Confirmed', tone: 'plain' },
  fulfilled: { title: 'Sent out', status: 'Sent', tone: 'plain' },
  out_for_delivery: { title: 'Out for delivery', status: 'On the way', tone: 'plain' },
  delivered: { title: 'Delivered', status: 'Delivered', tone: 'good' },
  late: { title: 'Running late', status: 'Late', tone: 'bad' },
  attempt_failed: { title: 'Delivery attempt failed', status: 'Missed', tone: 'bad' },
  returned: { title: 'Came back', status: 'Returned', tone: 'bad' },
  cancelled: { title: 'Cancelled', status: 'Cancelled', tone: 'plain' },
  paid: { title: 'Paid', status: 'Paid', tone: 'good' },
  pay_by: { title: 'Day to pay set', status: 'Promised', tone: 'plain' },
}

/** An order's step as a line of the day: money in under Money, the rest under Orders. */
function orderEvent(e: {
  id: string
  order_id: string
  kind: string
  actor_type: string
  detail: string | null
  created_at: string
  number: number
  customer_name: string | null
}): AiDayEvent {
  const words = ORDER_WORDS[e.kind] ?? { title: e.kind, status: '', tone: 'plain' as const }
  const who = e.customer_name?.trim()
  const by = e.actor_type === 'ai' ? ' by the AI' : ''
  return {
    id: e.id,
    group: e.kind === 'paid' ? 'money' : 'orders',
    at: new Date(e.created_at).toISOString(),
    title:
      e.kind === 'paid'
        ? `${who ?? 'A customer'} paid for order #${e.number}`
        : `Order #${e.number}${who ? ` for ${who}` : ''}: ${words.title.toLowerCase()}${by}`,
    detail: e.detail,
    status: words.status || null,
    tone: words.tone,
    opens: { kind: 'order', number: e.number },
  }
}

/**
 * The AI's day for the owner, across the shop: what it's doing now, what it sold and took in, what needs them
 * (chats, held actions, posts), and one timeline of chats, orders, money, posts and routines. Reads the AI activity
 * log, chats, orders, payments, posts, routine runs and costs for the period in the owner's time zone.
 */
export function aiDayRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()

  // From the start of the first day to the end of today, in the owner's time zone; 0 days is yesterday alone.
  const bounds = (days: number, tz: string) => {
    const today = sql`date_trunc('day', now() at time zone ${tz})`
    if (days === 0) {
      return {
        from: sql`((${today} - interval '1 day') at time zone ${tz})`,
        to: sql`(${today} at time zone ${tz})`,
      }
    }
    const from = sql`((${today} - make_interval(days => ${days - 1})) at time zone ${tz})`
    const to = sql`((${today} + interval '1 day') at time zone ${tz})`
    return { from, to }
  }
  const activity = (where: ReturnType<typeof sql>) => sql`
    select a.id, a.conversation_id, a.kind, a.summary, a.data, a.reviewed_at, a.created_at, ct.name, i.channel
    from ai_activity a
    left join conversations c on c.id = a.conversation_id
    left join contacts ct on ct.id = c.contact_id
    left join inboxes i on i.id = c.inbox_id
    where ${where}`

  app.get('/', can('read', 'Report'), zValidator('query', aiDayQuery), async (c) => {
    const { days, tz } = c.req.valid('query')
    const { from, to } = bounds(days, tz)
    const inDay = (column: ReturnType<typeof sql>) => sql`${column} >= ${from} and ${column} < ${to}`
    const { currency } = await getWorkspace(db)

    const [counts, sales, cost, rows, waiting, gaps, runs, flagged, chatRows] = await Promise.all([
      db.execute<{ chats: number; handled_alone: number; handed_over: number }>(sql`
        with chats as (
          select distinct m.conversation_id as id from messages m
          where m.direction = 'inbound' and ${inDay(sql`m.created_at`)}
        ), handed as (
          select distinct conversation_id as id from ai_activity
          where kind = 'handed_over' and ${inDay(sql`created_at`)}
        )
        select
          (select count(*)::int from chats) as chats,
          (select count(*)::int from handed) as handed_over,
          (select count(*)::int from chats ch
            where exists (select 1 from messages r where r.conversation_id = ch.id and r.sender_type = 'ai'
              and r.direction = 'outbound' and ${inDay(sql`r.created_at`)})
            and not exists (select 1 from handed h where h.id = ch.id)
            and not exists (select 1 from messages r where r.conversation_id = ch.id and r.sender_type = 'user'
              and r.direction = 'outbound' and not r.is_private and ${inDay(sql`r.created_at`)})
          ) as handled_alone`),
      db.execute<{ orders: number; confirmed: number; total: number }>(sql`
        select count(*)::int as orders,
          count(*) filter (where status in ('confirmed', 'fulfilled'))::int as confirmed,
          coalesce(sum(total) filter (where currency = ${currency}), 0)::float as total
        from orders where created_by = 'ai' and status <> 'cancelled' and ${inDay(sql`created_at`)}`),
      db.execute<{ usd: number }>(sql`
        select coalesce(sum(cost_usd), 0)::float as usd from ai_usage where ${inDay(sql`created_at`)}`),
      db.execute<Row>(sql`${activity(inDay(sql`a.created_at`))} order by a.created_at desc limit 400`),
      // Handed over today and still waiting: no teammate has written since.
      db.execute<{ id: string; conversation_id: string; reason: string; at: Date; last_in: Date | null } & Row>(sql`
        select distinct on (a.conversation_id) a.id, a.conversation_id, coalesce(a.data->>'reason', a.summary) as reason,
          a.created_at as at, ct.name, i.channel,
          (select max(m.created_at) from messages m where m.conversation_id = a.conversation_id
            and m.direction = 'inbound') as last_in
        from ai_activity a
        join conversations c on c.id = a.conversation_id
        left join contacts ct on ct.id = c.contact_id
        left join inboxes i on i.id = c.inbox_id
        where a.kind = 'handed_over' and ${inDay(sql`a.created_at`)} and a.reviewed_at is null
          and c.status <> 'resolved'
          and not exists (select 1 from messages r where r.conversation_id = a.conversation_id
            and r.sender_type = 'user' and r.direction = 'outbound' and not r.is_private and r.created_at > a.created_at)
        order by a.conversation_id, a.created_at desc`),
      db.execute<{ id: string; title: string; content: string; count: number; created_at: Date }>(sql`
        select id, title, content, count, created_at from learnings
        where status = 'proposed' and kind in ('gap', 'knowledge') and count >= 2
        order by count desc, created_at desc limit 3`),
      db.execute<{
        id: string
        routine_id: string
        name: string
        status: string
        report: string
        error: string | null
        steps: number
        at: string
      }>(sql`
        select rr.id, rr.routine_id, r.name, rr.status, rr.report, rr.error,
          jsonb_array_length(rr.actions)::int as steps, rr.started_at as at
        from routine_runs rr join routines r on r.id = rr.routine_id
        where rr.status in ('done', 'quiet', 'failed') and ${inDay(sql`rr.started_at`)}
        order by rr.started_at desc limit 50`),
      db.execute<{
        id: string
        conversation_id: string
        summary: string
        at: string
        name: string | null
        channel: Channel | null
      }>(sql`
        select cr.id, cr.conversation_id, cr.summary, cr.created_at as at, ct.name, i.channel
        from chat_reviews cr
        join conversations c on c.id = cr.conversation_id
        left join contacts ct on ct.id = c.contact_id left join inboxes i on i.id = c.inbox_id
        where cr.flagged and cr.verdict is null and ${inDay(sql`cr.created_at`)}
        order by cr.created_at desc limit 10`),
      db.execute<{
        id: string
        name: string | null
        channel: Channel | null
        at: string
        team: boolean
        ai: boolean
        buying: BuyingIntent | null
        asked: string | null
      }>(sql`
        with seen as (
          select conversation_id, created_at from messages
          where ${inDay(sql`created_at`)} and not is_private and sender_type <> 'system'
          union all
          select conversation_id, created_at from ai_activity
          where ${inDay(sql`created_at`)} and conversation_id is not null
        ), day as (select conversation_id, max(created_at) as at from seen group by 1)
        select c.id, ct.name, i.channel, day.at, c.buying,
          exists (select 1 from messages r where r.conversation_id = c.id and r.sender_type = 'user'
            and r.direction = 'outbound' and not r.is_private and ${inDay(sql`r.created_at`)}) as team,
          exists (select 1 from messages r where r.conversation_id = c.id and r.sender_type = 'ai'
            and r.direction = 'outbound' and ${inDay(sql`r.created_at`)}) as ai,
          (select m.content from messages m where m.conversation_id = c.id and m.direction = 'inbound'
            and ${inDay(sql`m.created_at`)} order by m.created_at desc limit 1) as asked
        from day join conversations c on c.id = day.conversation_id
        left join contacts ct on ct.id = c.contact_id left join inboxes i on i.id = c.inbox_id
        order by day.at desc limit 300`),
    ])

    const [now, paid, slips, held, approvedBefore, waitingPosts, orderEvents, postRows, settings, limit, month] =
      await Promise.all([
        // Chats the AI has been in during the last 10 minutes.
        db.execute<{ chats: number }>(sql`
          select count(distinct conversation_id)::int as chats from (
            select conversation_id from ai_activity where created_at > now() - interval '10 minutes'
            union
            select conversation_id from messages where sender_type = 'ai' and direction = 'outbound'
              and created_at > now() - interval '10 minutes'
          ) a where conversation_id is not null`),
        db.execute<{ total: number; payments: number }>(sql`
          select coalesce(sum(e.amount) filter (where o.currency = ${currency}), 0)::float as total,
            count(*)::int as payments
          from order_events e join orders o on o.id = e.order_id
          where e.kind = 'paid' and ${inDay(sql`e.created_at`)}`),
        // Payment slips the AI read and checked against an order, for a teammate to confirm.
        db.execute<{ n: number }>(sql`
          select count(*)::int as n from approvals where kind = 'payment_check' and ${inDay(sql`created_at`)}`),
        db.execute<{
          id: string
          kind: ApprovalKind
          conversation_id: string
          summary: string
          created_at: string
          name: string | null
          channel: Channel | null
        }>(sql`
          select a.id, a.kind, a.conversation_id, a.summary, a.created_at, ct.name, i.channel
          from approvals a
          join conversations c on c.id = a.conversation_id
          left join contacts ct on ct.id = c.contact_id left join inboxes i on i.id = c.inbox_id
          where a.status = 'pending' and a.kind <> 'reply'
          order by a.created_at desc limit 30`),
        db.execute<{ kind: ApprovalKind; n: number }>(sql`
          select kind, count(*)::int as n from approvals
          where status = 'approved' and decided_by_user_id is not null group by kind`),
        db.execute<{ id: string; caption: string; note: string; scheduled_at: string | null; created_at: string }>(sql`
          select id, caption, note, scheduled_at, created_at from posts where status = 'approval'
          order by coalesce(scheduled_at, created_at) limit 10`),
        db.execute<{
          id: string
          order_id: string
          kind: string
          actor_type: string
          detail: string | null
          created_at: string
          number: number
          customer_name: string | null
          conversation_id: string | null
        }>(sql`
          select e.id, e.order_id, e.kind, e.actor_type, e.detail, e.created_at, o.number, o.customer_name,
            o.conversation_id
          from order_events e join orders o on o.id = e.order_id
          where ${inDay(sql`e.created_at`)} and e.kind not in ('updated', 'customer_confirmed')
          order by e.created_at desc limit 200`),
        // Posts that went out in the period, and the AI's posts written in it.
        db.execute<{
          id: string
          caption: string
          status: string
          source: string
          at: string
          likes: number
          posted: boolean
        }>(sql`
          with latest as (
            select distinct on (post_id, account_id) post_id, likes from post_days order by post_id, account_id, day desc)
          select p.id, p.caption, p.status, p.source,
            case when p.status = 'posted' then p.scheduled_at else p.created_at end as at,
            coalesce((select sum(l.likes) from latest l where l.post_id = p.id), 0)::int as likes,
            p.status = 'posted' as posted
          from posts p
          where (p.status = 'posted' and ${inDay(sql`p.scheduled_at`)})
            or (p.source = 'ai' and p.status <> 'posted' and ${inDay(sql`p.created_at`)})
          order by at desc limit 50`),
        getAiSettingsCached(db),
        aiLimitCached(db),
        aiMonthStatus(db),
      ])

    // Raw queries return times as text.
    const all = rows.rows.map((r) => ({ ...r, created_at: new Date(r.created_at) }))
    const sentAfter = (r: Row) =>
      all
        .filter(
          (x) =>
            x.conversation_id === r.conversation_id &&
            (x.kind === 'replied' || x.kind === 'drafted') &&
            x.created_at >= r.created_at,
        )
        .at(-1)?.summary ?? null
    const approvedCount = new Map(approvedBefore.rows.map((r) => [r.kind, r.n]))
    const heldNeed = (a: (typeof held.rows)[number]): AiDayNeed => ({
      kind: 'approval',
      id: a.id,
      approvalKind: a.kind,
      conversationId: a.conversation_id,
      name: person(a.name),
      channel: a.channel,
      summary: a.summary,
      money: MONEY_KINDS.includes(a.kind),
      approvedBefore: approvedCount.get(a.kind) ?? 0,
      at: new Date(a.created_at).toISOString(),
    })
    // Money first, then people waiting, posts to approve, other held actions, then things to look at.
    const needs: AiDayNeed[] = [
      ...held.rows.filter((a) => MONEY_KINDS.includes(a.kind)).map(heldNeed),
      ...waiting.rows.map(
        (w): AiDayNeed => ({
          kind: 'waiting',
          id: w.id,
          conversationId: w.conversation_id,
          name: person(w.name),
          channel: w.channel,
          reason: w.reason,
          waitingMinutes: Math.max(0, Math.round((Date.now() - new Date(w.last_in ?? w.at).getTime()) / 60_000)),
          at: new Date(w.at).toISOString(),
        }),
      ),
      ...waitingPosts.rows.map(
        (p): AiDayNeed => ({
          kind: 'post',
          id: p.id,
          title: firstLine(p.caption),
          scheduledAt: p.scheduled_at ? new Date(p.scheduled_at).toISOString() : null,
          note: p.note,
          at: new Date(p.created_at).toISOString(),
        }),
      ),
      ...held.rows.filter((a) => !MONEY_KINDS.includes(a.kind)).map(heldNeed),
      ...all
        .filter((r) => r.kind === 'reply_stopped' && !r.reviewed_at)
        .map(
          (r): AiDayNeed => ({
            kind: 'stopped',
            id: r.id,
            conversationId: r.conversation_id,
            name: person(r.name),
            channel: r.channel,
            summary: r.summary,
            original: r.data.original ?? '',
            sent: sentAfter(r),
            at: r.created_at.toISOString(),
          }),
        ),
      ...flagged.rows
        .filter((f) => !waiting.rows.some((w) => w.conversation_id === f.conversation_id))
        .map(
          (f): AiDayNeed => ({
            kind: 'flagged',
            id: f.id,
            conversationId: f.conversation_id,
            name: person(f.name),
            channel: f.channel,
            summary: f.summary,
            at: new Date(f.at).toISOString(),
          }),
        ),
      ...gaps.rows.map(
        (g): AiDayNeed => ({
          kind: 'gap',
          id: g.id,
          title: g.title,
          question: g.content,
          count: g.count,
          at: new Date(g.created_at).toISOString(),
        }),
      ),
    ]

    // Each chat: what the customer asked and how it ended. A sale beats a handover beats a reply.
    const waitingIds = new Set(waiting.rows.map((w) => w.conversation_id))
    const chatList: AiDayChat[] = chatRows.rows.map((ch) => {
      const mine = all.filter((r) => r.conversation_id === ch.id)
      const order = mine.find((r) => r.kind === 'order_placed')
      const handed = mine.find((r) => r.kind === 'handed_over')
      const replied = mine.some((r) => r.kind === 'replied' || r.kind === 'drafted' || r.kind === 'reply_stopped')
      const quiet = mine.some((r) => r.kind === 'quiet')
      const isWaiting = waitingIds.has(ch.id)
      const base = {
        conversationId: ch.id,
        name: person(ch.name),
        channel: ch.channel,
        asked: ch.asked ?? '',
        waiting: isWaiting,
        buying: ch.buying,
        at: new Date(ch.at).toISOString(),
      }
      if (order) {
        const d = order.data
        const total = d.total != null && d.currency ? ` · ${money(d.total, d.currency)}` : ''
        return { ...base, outcome: 'sold' as const, note: `Sold${total}` }
      }
      if (handed) {
        const kind = handed.data.handover ?? 'ai-chose'
        const why = kind === 'ai-chose' ? (handed.data.reason ?? handed.summary) : HANDOVER_LABELS[kind]
        const short = why.length > 40 ? `${why.slice(0, 39).trimEnd()}…` : why
        return {
          ...base,
          outcome: 'handed' as const,
          handover: kind,
          note: `${short} · ${isWaiting ? 'waiting on you' : ch.team ? 'you replied' : 'handed to you'}`,
        }
      }
      // Messages back up the log, for chats from before it started.
      if (replied || (ch.ai && !ch.team)) return { ...base, outcome: 'done' as const, note: 'Done by AI' }
      if (quiet) return { ...base, outcome: 'quiet' as const, note: 'Nothing to answer' }
      return { ...base, outcome: 'team' as const, note: ch.team ? 'Your team replied' : 'No reply yet' }
    })

    const reasonCounts = new Map<HandoverKind, number>()
    for (const r of all) {
      if (r.kind !== 'handed_over') continue
      const kind = r.data.handover ?? 'ai-chose'
      reasonCounts.set(kind, (reasonCounts.get(kind) ?? 0) + 1)
    }
    const n = counts.rows[0]
    const sl = sales.rows[0]
    const chatsNow = now.rows[0]?.chats ?? 0
    return c.json({
      days,
      live: {
        state: !settings.enabled ? 'off' : limit.paused ? 'paused' : chatsNow > 0 ? 'working' : 'idle',
        chatsNow,
      },
      chatList,
      chats: n?.chats ?? 0,
      handledAlone: n?.handled_alone ?? 0,
      handedOver: n?.handed_over ?? 0,
      sales: { total: sl?.total ?? 0, currency, orders: sl?.orders ?? 0, confirmed: sl?.confirmed ?? 0 },
      paidIn: {
        total: paid.rows[0]?.total ?? 0,
        currency,
        payments: paid.rows[0]?.payments ?? 0,
        slipsChecked: slips.rows[0]?.n ?? 0,
      },
      costUsd: cost.rows[0]?.usd ?? 0,
      month: { spentUsd: month.spent, limitUsd: month.limit },
      needs,
      reasons: [...reasonCounts]
        .map(([kind, count]) => ({ kind, label: HANDOVER_LABELS[kind], count }))
        .sort((a, b) => b.count - a.count),
      events: [
        ...orderEvents.rows.map(orderEvent),
        ...postRows.rows.map(
          (p): AiDayEvent => ({
            id: `post-${p.id}`,
            group: 'posts',
            at: new Date(p.at).toISOString(),
            title: p.posted ? `Posted “${firstLine(p.caption)}”` : `Wrote a post: “${firstLine(p.caption)}”`,
            detail: null,
            status: p.posted
              ? `${p.likes} ${p.likes === 1 ? 'like' : 'likes'}`
              : p.status === 'approval'
                ? 'Needs your OK'
                : 'Draft',
            tone: 'plain',
            opens: { kind: 'post', postId: p.id },
          }),
        ),
        ...runs.rows.map(
          (r): AiDayEvent => ({
            id: r.id,
            group: 'routines',
            at: new Date(r.at).toISOString(),
            title: r.name,
            detail:
              r.status === 'failed'
                ? (r.error ?? 'Didn’t finish')
                : r.status === 'quiet'
                  ? 'Nothing needed doing'
                  : (r.report.split('\n').find((l) => l.trim()) ?? '').replace(/^[#*\-\s]+/, '').slice(0, 160) ||
                    `${r.steps} ${r.steps === 1 ? 'step' : 'steps'}`,
            status: r.status === 'failed' ? 'Stopped' : r.status === 'quiet' ? 'Quiet' : 'Done',
            tone: r.status === 'failed' ? 'bad' : 'plain',
            opens: { kind: 'run', runId: r.id, routineId: r.routine_id },
          }),
        ),
      ].sort((a, b) => b.at.localeCompare(a.at)),
    } satisfies AiDay)
  })

  // One routine run for the side panel: its steps, where it stopped, and what it changed in the shop.
  app.get('/run/:runId', can('read', 'Report'), async (c) => {
    const [row] = await db
      .select({ run: routineRuns, name: routines.name })
      .from(routineRuns)
      .innerJoin(routines, eq(routines.id, routineRuns.routineId))
      .where(eq(routineRuns.id, c.req.param('runId')))
    if (!row) return c.json({ error: 'Run not found' }, 404)
    const { run } = row
    const [costs, changes] = await Promise.all([
      costByTrace(db, run.aiTraceId ? [run.aiTraceId] : []),
      shopChanges(db, {
        run: { routineId: run.routineId, from: run.startedAt, to: run.finishedAt ?? new Date() },
      }),
    ])
    return c.json({
      routineId: run.routineId,
      name: row.name,
      run: toRoutineRunItem(run, costs.get(run.aiTraceId ?? '') ?? null),
      changes,
    } satisfies AiDayRun)
  })

  // One chat's story on that day: the customer's messages, the AI's replies and what it did, the team's replies.
  app.get('/chat/:conversationId', can('read', 'Report'), zValidator('query', aiDayQuery), async (c) => {
    const { days, tz } = c.req.valid('query')
    const conversationId = c.req.param('conversationId')
    const { from, to } = bounds(days, tz)
    const [head, messages, events] = await Promise.all([
      db.execute<{ name: string | null; channel: Channel | null }>(sql`
        select ct.name, i.channel from conversations c
        left join contacts ct on ct.id = c.contact_id left join inboxes i on i.id = c.inbox_id
        where c.id = ${conversationId}`),
      db.execute<{ id: string; created_at: Date; direction: string; sender_type: string; content: string }>(sql`
        select id, created_at, direction, sender_type, content from messages
        where conversation_id = ${conversationId} and not is_private and sender_type <> 'system'
          and created_at >= ${from} and created_at < ${to}
        order by created_at limit 200`),
      db.execute<Row>(
        sql`${activity(sql`a.conversation_id = ${conversationId} and a.created_at >= ${from}
        and a.created_at < ${to} and a.kind not in ('replied', 'nudged', 'drafted')`)} order by a.created_at`,
      ),
    ])
    const h = head.rows[0]
    if (!h) return c.json({ error: 'Chat not found' }, 404)
    const items: AiDayStory['items'] = [
      ...messages.rows.map((m) => ({
        id: m.id,
        at: new Date(m.created_at).toISOString(),
        who: (m.direction === 'inbound' ? 'customer' : m.sender_type === 'ai' ? 'ai' : 'team') as
          | 'customer'
          | 'ai'
          | 'team',
        text: m.content,
      })),
      ...events.rows.map((e) => ({
        id: e.id,
        at: new Date(e.created_at).toISOString(),
        who: 'event' as const,
        text: e.summary,
        kind: e.kind,
        data: e.data,
      })),
    ].sort((a, b) => a.at.localeCompare(b.at))
    return c.json({ conversationId, name: person(h.name), channel: h.channel, items } satisfies AiDayStory)
  })

  // "Looks fine": a flagged item leaves Needs you.
  app.post('/:id/reviewed', can('read', 'Report'), async (c) => {
    await db
      .update(aiActivity)
      .set({ reviewedAt: new Date(), reviewedByUserId: c.get('user').id })
      .where(eq(aiActivity.id, c.req.param('id')))
    return c.json({ ok: true })
  })

  return app
}
