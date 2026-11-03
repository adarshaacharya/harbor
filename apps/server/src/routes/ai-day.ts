import { zValidator } from '@hono/zod-validator'
import { aiActivity, type Db, eq, getWorkspace, sql } from '@omni/db'
import {
  type AiActivityData,
  type AiActivityKind,
  type AiDay,
  type AiDayChat,
  type AiDayItem,
  type AiDayNeed,
  type AiDayStory,
  aiDayQuery,
  type BuyingIntent,
  type Channel,
  HANDOVER_LABELS,
  type HandoverKind,
} from '@omni/shared'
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

/** One timeline line per action; several replies or quiet messages in a row become one line. */
function timeline(rows: Row[]): AiDayItem[] {
  const items: AiDayItem[] = []
  for (const r of rows) {
    const at = r.created_at.toISOString()
    const who = person(r.name)
    const last = items.at(-1)
    if ((r.kind === 'replied' || r.kind === 'quiet') && last?.kind === r.kind) {
      last.count = (last.count ?? 1) + 1
      last.title = r.kind === 'replied' ? `Answered ${last.count} messages` : `Stayed quiet on ${last.count} messages`
      last.conversationId = null
      last.detail = null
      continue
    }
    const base = { id: r.id, kind: r.kind, at, conversationId: r.conversation_id }
    const d = r.data
    switch (r.kind) {
      case 'replied':
        items.push({ ...base, title: `Answered ${who}`, detail: r.summary })
        break
      case 'quiet':
        items.push({
          ...base,
          title: `Stayed quiet with ${who}`,
          detail: d.customerText ? `“${d.customerText}”` : null,
        })
        break
      case 'drafted':
        items.push({ ...base, title: `Wrote a draft for ${who}`, detail: 'Waiting for a teammate' })
        break
      case 'nudged':
        items.push({ ...base, title: `Followed up with ${who}`, detail: r.summary })
        break
      case 'handed_over':
        items.push({ ...base, title: `Handed ${who} to you`, detail: d.reason ?? r.summary })
        break
      case 'reply_stopped':
        items.push({ ...base, title: `Stopped a reply to ${who}`, detail: `${r.summary} · rewrote it` })
        break
      case 'order_placed':
        items.push({
          ...base,
          title: `Sold ${r.summary} to ${who}`,
          detail: `Order #${d.orderNumber}${d.total != null && d.currency ? ` · ${money(d.total, d.currency)}` : ''}`,
        })
        break
      case 'payment_link':
        items.push({ ...base, title: `Sent payment details to ${who}`, detail: `Order #${d.orderNumber}` })
        break
      case 'follow_up':
        items.push({ ...base, title: `Will follow up with ${who}`, detail: r.summary })
        break
      case 'draft_approved':
        items.push({ ...base, title: `A teammate sent the draft to ${who}`, detail: null })
        break
      case 'draft_edited':
        items.push({ ...base, title: `A teammate edited the draft to ${who}`, detail: d.sentText ?? null })
        break
      case 'draft_rejected':
        items.push({ ...base, title: `A teammate discarded the draft to ${who}`, detail: r.summary })
        break
    }
  }
  return items
}

/**
 * The AI's day for the owner: what it did, what it sold, why it handed over, and what needs them. Reads the AI
 * activity log plus chats, orders and costs for one day in the owner's time zone.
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
      db.execute<{ id: string; routine_id: string; name: string; status: string; report: string; at: string }>(sql`
        select rr.id, rr.routine_id, r.name, rr.status, rr.report, rr.started_at as at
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
    const needs: AiDayNeed[] = [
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
    const s = sales.rows[0]
    return c.json({
      days,
      chatList,
      chats: n?.chats ?? 0,
      handledAlone: n?.handled_alone ?? 0,
      handedOver: n?.handed_over ?? 0,
      sales: { total: s?.total ?? 0, currency, orders: s?.orders ?? 0, confirmed: s?.confirmed ?? 0 },
      costUsd: cost.rows[0]?.usd ?? 0,
      needs,
      reasons: [...reasonCounts]
        .map(([kind, count]) => ({ kind, label: HANDOVER_LABELS[kind], count }))
        .sort((a, b) => b.count - a.count),
      timeline: [
        ...timeline(all),
        ...runs.rows.map(
          (r): AiDayItem => ({
            id: r.id,
            kind: 'routine',
            routineId: r.routine_id,
            at: new Date(r.at).toISOString(),
            title: r.name,
            detail:
              r.status === 'failed'
                ? 'Didn’t finish'
                : r.status === 'quiet'
                  ? 'Nothing to report'
                  : (r.report.split('\n').find((l) => l.trim()) ?? '').replace(/^[#*\-\s]+/, '').slice(0, 160) ||
                    'Done',
            conversationId: null,
          }),
        ),
      ].sort((a, b) => b.at.localeCompare(a.at)),
    } satisfies AiDay)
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
