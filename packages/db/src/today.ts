import {
  type ApprovalCard,
  type ApprovalKind,
  type AskRisk,
  formatMoney,
  hasEmptyValue,
  MONEY_APPROVALS,
  type TodayAction,
  type TodayData,
  type TodayItem,
  type TodayKind,
  type TodayNumber,
} from '@harbor/shared'
import { sql } from 'drizzle-orm'
import { customersOwing } from './balances.ts'
import { latestThemes, unmetDemand } from './demand.ts'
import type { Db } from './index.ts'
import { LOW_REVIEW } from './reviews.ts'
import { getWorkspace } from './routing.ts'
import { aiLimitCached } from './usage.ts'

/** Where the sales agent's tests live. */
const TESTS_PAGE = '/agents/sales?tab=memory'

/** Unmet demand looks back this far. */
const DEMAND_DAYS = 7

/** Handed-over chats older than this drop off Today (they're still in the inbox). */
const HANDED_OVER_DAYS = 7

/** The chip each kind of ask gets on Today. */
const ASK_KIND: Record<ApprovalKind, TodayKind> = {
  refund: 'money',
  reward: 'money',
  payment_check: 'money',
  payment_link: 'money',
  order_change: 'order',
  return: 'return',
  reply: 'draft',
  nudge: 'draft',
  comment_reply: 'draft',
  custom_action: 'action',
  change: 'change',
  question: 'question',
}

/** What Approve does for each kind, as its button says it. */
const APPROVE: Record<ApprovalKind, string> = {
  refund: 'Refund',
  reward: 'Send thank-you',
  payment_link: 'Send link',
  payment_check: 'Money arrived',
  return: 'Accept return',
  order_change: 'Approve',
  nudge: 'Send',
  custom_action: 'Do it',
  reply: 'Send',
  comment_reply: 'Send',
  change: 'Approve',
  question: 'Answer',
}

type AskRow = {
  id: string
  kind: ApprovalKind
  summary: string
  text: string | null
  card: ApprovalCard | null
  risk: AskRisk
  expires_at: string | null
  created_at: string
  payload: Record<string, unknown>
  conversation_id: string | null
  name: string | null
  total: number | null
  currency: string | null
  number: number | null
}

/** Postgres timestamps as ISO strings, the shape the web app reads. */
const iso = (v: string | Date | null) => (v == null ? null : new Date(v).toISOString())
const isoNow = (v: string | Date) => new Date(v).toISOString()

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/** One ask as a Today item: what it is, the money at stake, its deadline and its one button. */
function askItem(a: AskRow): TodayItem {
  const who = a.name ?? 'a customer'
  const amount =
    a.kind === 'refund'
      ? num(a.payload.amount)
      : a.kind === 'payment_check'
        ? (num(a.payload.expected) ?? a.total)
        : a.total
  const currency = (typeof a.payload.currency === 'string' && a.payload.currency) || a.currency
  const money = amount != null && currency ? formatMoney(amount, currency) : null
  const order = a.number ? `order #${a.number}` : 'an order'
  const title =
    a.card?.title ??
    {
      refund: `Refund ${money ?? ''} to ${who}`.replace('  ', ' '),
      payment_check: `Check ${who}’s payment for ${order}`,
      payment_link: `Send payment details to ${who}`,
      return: `Return from ${who}`,
      reply: `Reply to ${who}`,
      nudge: `Follow-up to ${who}`,
      comment_reply: `Reply to ${a.payload.fromName ?? 'a comment'}’s comment`,
      order_change: a.summary,
      custom_action: a.summary,
      change: a.summary,
      question: a.summary,
      reward: `Thank ${who} for a referral`,
    }[a.kind]
  const chat = a.conversation_id ? `/inbox/${a.conversation_id}` : null
  const kind: TodayKind = a.kind === 'change' && a.risk === 'high' ? 'money' : ASK_KIND[a.kind]
  const draft = a.kind === 'reply' || a.kind === 'nudge' || a.kind === 'comment_reply'
  const action: TodayAction =
    a.kind === 'question'
      ? { do: 'answer', askId: a.id, label: 'Answer', options: a.card?.notes ?? [] }
      : draft && hasEmptyValue(a.text) && chat
        ? { do: 'open', href: chat, label: 'Open chat' }
        : {
            do: 'approve',
            askId: a.id,
            label: a.kind === 'refund' && money ? `Refund ${money}` : APPROVE[a.kind],
          }
  const detail = draft
    ? a.text
    : a.card?.rows?.[0]
      ? `${a.card.rows[0].name}: ${a.card.rows[0].from ? `${a.card.rows[0].from} → ` : ''}${a.card.rows[0].to}${
          (a.card.rows.length ?? 0) > 1 ? ` and ${a.card.rows.length - 1} more` : ''
        }`
      : a.card?.notes?.[0] && a.kind !== 'question'
        ? a.card.notes[0]
        : title === a.summary
          ? null
          : a.summary
  return {
    id: `ask:${a.id}`,
    kind,
    askKind: a.kind,
    title,
    detail,
    rule: (a.payload.rule as TodayItem['rule']) ?? null,
    amount,
    currency: currency ?? null,
    risk: a.risk,
    dueAt: iso(a.expires_at),
    since: isoNow(a.created_at),
    action,
    href: chat ?? `/approve/${a.id}`,
    heldFromGroup: heldFromGroup(a, draft),
  }
}

/** Why an ask is decided on its own, never in a group approve; null when it can go with others of its kind. */
function heldFromGroup(a: AskRow, draft: boolean): string | null {
  if ((MONEY_APPROVALS as readonly string[]).includes(a.kind)) return 'Money: approve alone'
  if (a.risk === 'high') return 'High risk: approve alone'
  if (a.card?.blocked) return 'Can’t be approved as it is'
  if (draft && hasEmptyValue(a.text)) return 'Has a blank to fill'
  return null
}

const RISK_ORDER: Record<AskRisk, number> = { high: 0, medium: 1, low: 2 }

/** Riskiest first (money), then whatever closes soonest, then the most money, then the oldest. */
export function rankToday(items: TodayItem[]) {
  return [...items].sort(
    (a, b) =>
      RISK_ORDER[a.risk] - RISK_ORDER[b.risk] ||
      (a.dueAt ? Date.parse(a.dueAt) : Number.POSITIVE_INFINITY) -
        (b.dueAt ? Date.parse(b.dueAt) : Number.POSITIVE_INFINITY) ||
      (b.amount ?? 0) - (a.amount ?? 0) ||
      Date.parse(a.since) - Date.parse(b.since),
  )
}

/**
 * Today: everything waiting for a person, ranked, with one button each; how the shop did since yesterday; unmet
 * demand and what customers talked about. The page and the morning brief read the same.
 */
export async function todayData(db: Db): Promise<TodayData> {
  const { currency, salesTarget, timezone } = await getWorkspace(db)
  const [asks, questions, posts, orders, handed, broken, lowReviews] = await Promise.all([
    db.execute<AskRow>(sql`
      select a.id, a.kind, a.summary, a.text, a.card, a.risk, a.expires_at, a.created_at, a.payload, a.conversation_id,
        ct.name, o.total::float as total, o.currency, o.number
      from approvals a
      left join conversations c on c.id = a.conversation_id
      left join contacts ct on ct.id = c.contact_id
      left join orders o on o.id::text = a.payload->>'orderId'
      where a.status = 'pending' and (a.expires_at is null or a.expires_at > now())
      order by a.created_at desc limit 200`),
    db.execute<{ id: string; question: string; conversation_id: string; created_at: string; name: string | null }>(
      sql`
      select q.id, q.question, q.conversation_id, q.created_at, ct.name
      from owner_questions q
      join conversations c on c.id = q.conversation_id
      left join contacts ct on ct.id = c.contact_id
      where q.status = 'pending' order by q.created_at limit 50`,
    ),
    db.execute<{ id: string; caption: string; note: string; scheduled_at: string | null; created_at: string }>(sql`
      select id, caption, note, scheduled_at, created_at from posts where status = 'approval'
      order by coalesce(scheduled_at, created_at) limit 30`),
    db.execute<{
      id: string
      number: number
      customer_name: string | null
      total: number
      currency: string
      created_at: string
      conversation_id: string | null
    }>(sql`
      select id, number, customer_name, total::float as total, currency, created_at, conversation_id
      from orders where status = 'pending' order by created_at limit 50`),
    // Handed over and still waiting: no teammate has written since.
    db.execute<{ conversation_id: string; reason: string; at: string; name: string | null }>(sql`
      select distinct on (a.conversation_id) a.conversation_id, coalesce(a.data->>'reason', a.summary) as reason,
        a.created_at as at, ct.name
      from ai_activity a
      join conversations c on c.id = a.conversation_id
      left join contacts ct on ct.id = c.contact_id
      where a.kind = 'handed_over' and a.created_at > now() - make_interval(days => ${HANDED_OVER_DAYS})
        and a.reviewed_at is null and c.status <> 'resolved'
        and not exists (select 1 from messages r where r.conversation_id = a.conversation_id
          and r.sender_type = 'user' and r.direction = 'outbound' and not r.is_private and r.created_at > a.created_at)
      order by a.conversation_id, a.created_at desc`),
    // Tests that passed before and fail on their latest run: something the owner changed broke them.
    db.execute<{ id: string; name: string; at: string }>(sql`
        select t.id, t.name, last.created_at as at from test_chats t
        join lateral (select passed, created_at from test_chat_runs where test_id = t.id
          order by created_at desc limit 1) last on true
        join lateral (select passed from test_chat_runs where test_id = t.id
          order by created_at desc offset 1 limit 1) prev on true
        where not last.passed and prev.passed`),
    // Low reviews from the last week: the owner may want to make it right.
    db.execute<{
      id: string
      rating: number
      text: string | null
      name: string | null
      conversation_id: string | null
      created_at: string
    }>(sql`
        select r.id, r.rating, r.text, c.name, r.conversation_id, r.created_at
        from reviews r join contacts c on c.id = r.contact_id
        where r.rating <= ${LOW_REVIEW} and not r.hidden and r.created_at > now() - interval '7 days'
        order by r.created_at desc limit 10`),
  ])

  const needs: TodayItem[] = [
    ...asks.rows.map(askItem),
    ...questions.rows.map(
      (q): TodayItem => ({
        id: `question:${q.id}`,
        kind: 'question',
        askKind: null,
        title: q.question,
        detail: `${q.name ?? 'A customer'} is waiting for the answer`,
        amount: null,
        currency: null,
        risk: 'low',
        dueAt: null,
        since: isoNow(q.created_at),
        action: { do: 'open', href: `/inbox/${q.conversation_id}`, label: 'Answer' },
        heldFromGroup: null,
        href: `/inbox/${q.conversation_id}`,
      }),
    ),
    ...posts.rows.map(
      (p): TodayItem => ({
        id: `post:${p.id}`,
        kind: 'post',
        askKind: null,
        title: (p.caption || p.note || 'A post').split('\n')[0]?.slice(0, 90) ?? 'A post',
        detail: p.scheduled_at ? 'Goes out at its time once you approve. Silence means it stays.' : null,
        amount: null,
        currency: null,
        risk: 'low',
        dueAt: iso(p.scheduled_at),
        since: isoNow(p.created_at),
        action: { do: 'approve_post', postId: p.id, label: 'Approve' },
        heldFromGroup: null,
        href: '/posts',
      }),
    ),
    ...orders.rows.map(
      (o): TodayItem => ({
        id: `order:${o.id}`,
        kind: 'order',
        askKind: null,
        title: `Confirm order #${o.number}${o.customer_name ? ` for ${o.customer_name}` : ''}`,
        detail: null,
        amount: o.total,
        currency: o.currency,
        risk: 'medium',
        dueAt: null,
        since: isoNow(o.created_at),
        action: { do: 'confirm_order', orderId: o.id, label: 'Confirm' },
        heldFromGroup: null,
        href: `/orders?order=${o.number}`,
      }),
    ),
    ...handed.rows.map(
      (h): TodayItem => ({
        id: `chat:${h.conversation_id}`,
        kind: 'handed_over',
        askKind: null,
        title: `${h.name ?? 'A customer'} is waiting for a person`,
        detail: h.reason,
        amount: null,
        currency: null,
        risk: 'low',
        dueAt: null,
        since: isoNow(h.at),
        action: { do: 'open', href: `/inbox/${h.conversation_id}`, label: 'Open chat' },
        heldFromGroup: null,
        href: `/inbox/${h.conversation_id}`,
      }),
    ),
    ...lowReviews.rows.map(
      (r): TodayItem => ({
        id: `review:${r.id}`,
        kind: 'review',
        askKind: null,
        title: `${r.name ?? 'A customer'} gave ${r.rating}★`,
        detail: r.text,
        amount: null,
        currency: null,
        risk: 'medium',
        dueAt: null,
        since: isoNow(r.created_at),
        action: r.conversation_id
          ? { do: 'open', href: `/inbox/${r.conversation_id}`, label: 'Open chat' }
          : { do: 'open', href: '/customers', label: 'Open' },
        heldFromGroup: null,
        href: r.conversation_id ? `/inbox/${r.conversation_id}` : null,
      }),
    ),
    ...broken.rows.map(
      (t): TodayItem => ({
        id: `test:${t.id}`,
        kind: 'test',
        askKind: null,
        title: `A test broke: ${t.name}`,
        detail: 'It passed before. Check what changed.',
        amount: null,
        currency: null,
        risk: 'medium',
        dueAt: null,
        since: isoNow(t.at),
        action: { do: 'open', href: TESTS_PAGE, label: 'See test' },
        heldFromGroup: null,
        href: TESTS_PAGE,
      }),
    ),
    // Khatabook's "due" digest: one line for everyone past the day they said they'd pay, not one per customer.
    ...lateToPay(await customersOwing(db)),
    // Ideas from market trends reports the owner hasn't acted on or dismissed (two weeks), as one line.
    ...trendIdeas(
      await db.execute<{ id: string; title: string; open: number; at: Date }>(sql`
        select id, coalesce(brief->>'title', question) as title, created_at as at,
          (select count(*)::int from jsonb_array_elements(ideas) i where i->>'status' = 'open') as open
        from market_reports where status = 'ready' and created_at > now() - interval '14 days'
        order by created_at desc`),
    ),
  ]

  const [sold, chats, customers, paid, cost, month] = await Promise.all([
    db.execute<{ total: number; orders: number; week_ago: number }>(sql`
      select
        coalesce(sum(total) filter (where created_at > now() - interval '1 day' and currency = ${currency}), 0)::float as total,
        count(*) filter (where created_at > now() - interval '1 day')::int as orders,
        coalesce(sum(total) filter (where created_at > now() - interval '8 days'
          and created_at <= now() - interval '7 days' and currency = ${currency}), 0)::float as week_ago
      from orders where status <> 'cancelled' and created_at > now() - interval '8 days'`),
    db.execute<{ chats: number; alone: number }>(sql`
      with chats as (
        select distinct conversation_id as id from messages
        where direction = 'inbound' and created_at > now() - interval '1 day'
      )
      select (select count(*)::int from chats) as chats,
        (select count(*)::int from chats ch
          where exists (select 1 from messages r where r.conversation_id = ch.id and r.sender_type = 'ai'
            and r.direction = 'outbound' and r.created_at > now() - interval '1 day')
          and not exists (select 1 from messages r where r.conversation_id = ch.id and r.sender_type = 'user'
            and r.direction = 'outbound' and not r.is_private and r.created_at > now() - interval '1 day')
          and not exists (select 1 from ai_activity h where h.conversation_id = ch.id and h.kind = 'handed_over'
            and h.created_at > now() - interval '1 day')) as alone`),
    db.execute<{ n: number }>(sql`select count(*)::int as n from contacts where created_at > now() - interval '1 day'`),
    db.execute<{ total: number }>(sql`
      select coalesce(sum(e.amount) filter (where o.currency = ${currency}), 0)::float as total
      from order_events e join orders o on o.id = e.order_id
      where e.kind = 'paid' and e.created_at > now() - interval '1 day'`),
    db.execute<{ usd: number }>(sql`
      select coalesce(sum(cost_usd), 0)::float as usd from ai_usage where created_at > now() - interval '1 day'`),
    aiLimitCached(db),
  ])
  const s = sold.rows[0] ?? { total: 0, orders: 0, week_ago: 0 }
  const target = salesTarget ? await monthTarget(db, salesTarget, currency, timezone) : null
  const ch = chats.rows[0] ?? { chats: 0, alone: 0 }
  const usd = (n: number) => `US$${n.toFixed(2)}`
  const all: (TodayNumber & { zero: boolean })[] = [
    ...(target
      ? [
          {
            key: 'month',
            label: 'This month',
            value: formatMoney(target.sold, currency),
            note: targetNote(target),
            zero: false,
          },
        ]
      : []),
    {
      key: 'sold',
      label: 'Sold',
      value: formatMoney(s.total, currency),
      note: `${s.orders} ${s.orders === 1 ? 'order' : 'orders'}`,
      zero: s.orders === 0,
    },
    {
      key: 'chats',
      label: 'Chats',
      value: String(ch.chats),
      note: ch.chats ? `${ch.alone} solved by AI` : null,
      zero: ch.chats === 0,
    },
    {
      key: 'customers',
      label: 'New customers',
      value: String(customers.rows[0]?.n ?? 0),
      note: null,
      zero: !customers.rows[0]?.n,
    },
    {
      key: 'paid',
      label: 'Paid in',
      value: formatMoney(paid.rows[0]?.total ?? 0, currency),
      note: null,
      zero: !paid.rows[0]?.total,
    },
    {
      key: 'ai',
      label: 'AI cost',
      value: usd(cost.rows[0]?.usd ?? 0),
      note: month.limit ? `${usd(month.spent)} of ${usd(month.limit)} this month` : null,
      zero: !cost.rows[0]?.usd,
    },
  ]
  return {
    sold: { total: s.total, orders: s.orders, weekAgo: s.week_ago, currency },
    needs: rankToday(needs),
    numbers: all.filter((n) => !n.zero).map(({ zero: _, ...n }) => n),
    hidden: all.filter((n) => n.zero).map((n) => n.label),
    demand: await unmetDemand(db, DEMAND_DAYS),
    themes: await latestThemes(db),
    bookings: await bookingsToday(db),
    target,
  } satisfies TodayData
}

/** Sold this calendar month in the shop's time zone, and the days left in it counting today. */
async function monthTarget(db: Db, target: number, currency: string, timezone: string) {
  const { rows } = await db.execute<{ sold: number; days_left: number }>(sql`
    with local as (select now() at time zone ${timezone} as now)
    select
      (select coalesce(sum(total), 0)::float from orders
        where status <> 'cancelled' and currency = ${currency}
          and created_at >= date_trunc('month', (select now from local)) at time zone ${timezone}) as sold,
      extract(day from date_trunc('month', (select now from local)) + interval '1 month'
        - date_trunc('day', (select now from local)))::int as days_left`)
  const row = rows[0] ?? { sold: 0, days_left: 1 }
  return { sold: row.sold, target, daysLeft: row.days_left, currency }
}

/** "40% of NPR 300,000 · NPR 12,000 a day to go", or that the target is met. */
export function targetNote(t: NonNullable<TodayData['target']>) {
  const pct = Math.floor((t.sold / t.target) * 100)
  const of = `${pct}% of ${formatMoney(t.target, t.currency)}`
  if (t.sold >= t.target) return `${of} · target met`
  return `${of} · ${formatMoney(Math.ceil((t.target - t.sold) / Math.max(1, t.daysLeft)), t.currency)} a day to go`
}

/** The shop's bookings still on for the rest of its day, for Today and the morning brief. */
async function bookingsToday(db: Db) {
  const { timezone } = await getWorkspace(db)
  const { rows } = await db.execute<{ id: string; starts_at: string; customer: string | null; service: string }>(sql`
    select b.id, b.starts_at, c.name as customer, p.name as service
    from bookings b join contacts c on c.id = b.contact_id join products p on p.id = b.product_id
    where b.status = 'booked' and b.starts_at >= now()
      and b.starts_at < (date_trunc('day', now() at time zone ${timezone}) + interval '1 day') at time zone ${timezone}
    order by b.starts_at limit 20`)
  return rows.map((r) => ({
    id: r.id,
    startsAt: new Date(r.starts_at).toISOString(),
    customer: r.customer ?? 'A customer',
    service: r.service,
  }))
}

/** One Today line for every customer past the day they said they'd pay, in the shop's main currency. */
function lateToPay(owing: Awaited<ReturnType<typeof customersOwing>>): TodayItem[] {
  const late = owing.filter((c) => c.lateDays !== null && c.lateDays > 0)
  const currency = late[0]?.currency
  if (!currency) return []
  const same = late.filter((c) => c.currency === currency)
  const names = same.slice(0, 3).map((c) => c.name)
  return [
    {
      id: 'owe:late',
      kind: 'money',
      askKind: null,
      title: `${same.length} ${same.length === 1 ? 'customer is' : 'customers are'} late to pay`,
      detail: `${names.join(', ')}${same.length > names.length ? ` and ${same.length - names.length} more` : ''}`,
      amount: Math.round(same.reduce((n, c) => n + c.owed, 0) * 100) / 100,
      currency,
      risk: 'medium',
      dueAt: null,
      since: new Date().toISOString(),
      action: { do: 'open', href: '/money?tab=owe', label: 'See who' },
      heldFromGroup: null,
      href: '/money?tab=owe',
    },
  ]
}

/** One Today line for open ideas from recent trends reports, opening the newest report that has any. */
function trendIdeas({ rows }: { rows: { id: string; title: string; open: number; at: Date }[] }): TodayItem[] {
  const withIdeas = rows.filter((r) => r.open > 0)
  const newest = withIdeas[0]
  if (!newest) return []
  const open = withIdeas.reduce((n, r) => n + r.open, 0)
  const href = `/products/trends?report=${newest.id}`
  return [
    {
      id: 'trends:ideas',
      kind: 'action',
      askKind: null,
      title: `Trends: ${open} ${open === 1 ? 'idea' : 'ideas'} waiting`,
      detail: newest.title,
      amount: null,
      currency: null,
      risk: 'low',
      dueAt: null,
      since: new Date(newest.at).toISOString(),
      action: { do: 'open', href, label: 'See ideas' },
      heldFromGroup: null,
      href,
    },
  ]
}
