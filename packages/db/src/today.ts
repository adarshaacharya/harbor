import {
  type ApprovalCard,
  type ApprovalKind,
  type AskRisk,
  alwaysAllowKeyOf,
  formatMoney,
  hasEmptyValue,
  MONEY_APPROVALS,
  plainText,
  type TodayAction,
  type TodayData,
  type TodayItem,
  type TodayKind,
} from '@harbor/shared'
import { sql } from 'drizzle-orm'
import { customersOwing } from './balances.ts'
import { latestThemes, unmetDemand } from './demand.ts'
import type { Db } from './index.ts'
import { LOW_REVIEW } from './reviews.ts'
import { getWorkspace } from './routing.ts'
import { listTargets } from './targets.ts'

/** Where the sales agent's tests live. */
const TESTS_PAGE = '/agents/sales?tab=memory'

/** Unmet demand looks back this far. */
const DEMAND_DAYS = 7

/** Handed-over chats, stopped replies and flagged chats older than this drop off (they're still in the inbox). */
const HANDED_OVER_DAYS = 7

/** An assistant chat's id, as the app makes them; fixed chats (Telegram, outside agents) aren't pages of their own. */
const CHAT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Approved this often, an ask that doesn't move money offers "Always allow". */
const TRUST_AFTER = 5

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

/** One ask as a Today item: what it is, the money at stake, its deadline, its button, and "Always allow" once trusted. */
function askItem(a: AskRow, approvedBefore: number): TodayItem {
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
  // Asked in one of the owner's assistant chats (fixed ones like Telegram's have no page): it opens there.
  const askedIn = typeof a.payload.chat === 'string' && CHAT_ID.test(a.payload.chat) ? a.payload.chat : null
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
    more:
      action.do === 'approve' &&
      !(MONEY_APPROVALS as readonly string[]).includes(a.kind) &&
      alwaysAllowKeyOf(a.kind) &&
      approvedBefore >= TRUST_AFTER
        ? [{ do: 'always_allow', askId: a.id, label: 'Always allow' }]
        : [],
    href: chat ?? (askedIn ? `/assistant/${askedIn}` : `/approve/${a.id}`),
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
 * Needs you: everything waiting for a person, ranked, with one button each (and quieter ones beside it). One list,
 * read by Home, the nav badge, the Ask panel and the morning brief, so every count matches. With a person, chats
 * assigned to someone else are left out: only what waits on *them* counts (Ramp's inbox rule).
 */
export async function needsYou(db: Db, { userId }: { userId?: string } = {}): Promise<TodayItem[]> {
  const yours = userId ? sql`(c.assignee_user_id is null or c.assignee_user_id = ${userId})` : sql`true`
  const [asks, questions, posts, orders, handed, broken, lowReviews, approved, stopped, flagged, gaps, runs] =
    await Promise.all([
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
        and a.reviewed_at is null and c.status <> 'resolved' and ${yours}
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
      // How often each kind was approved by a person, for "Always allow".
      db.execute<{ kind: ApprovalKind; n: number }>(sql`
      select kind, count(*)::int as n from approvals
      where status = 'approved' and decided_by_user_id is not null group by kind`),
      // Replies the checks stopped, not looked at yet.
      db.execute<{
        id: string
        conversation_id: string | null
        summary: string
        original: string | null
        at: string
        name: string | null
      }>(sql`
      select a.id, a.conversation_id, a.summary, a.data->>'original' as original, a.created_at as at, ct.name
      from ai_activity a
      left join conversations c on c.id = a.conversation_id
      left join contacts ct on ct.id = c.contact_id
      where a.kind = 'reply_stopped' and a.reviewed_at is null
        and a.created_at > now() - make_interval(days => ${HANDED_OVER_DAYS})
        and (c.id is null or ${yours})
      order by a.created_at desc limit 20`),
      // Chats the quality review flagged and nobody has judged.
      db.execute<{ id: string; conversation_id: string; summary: string; at: string; name: string | null }>(sql`
      select cr.id, cr.conversation_id, cr.summary, cr.created_at as at, ct.name
      from chat_reviews cr
      join conversations c on c.id = cr.conversation_id
      left join contacts ct on ct.id = c.contact_id
      where cr.flagged and cr.verdict is null
        and cr.created_at > now() - make_interval(days => ${HANDED_OVER_DAYS}) and ${yours}
      order by cr.created_at desc limit 20`),
      // What customers keep asking that the AI didn't know.
      db.execute<{ id: string; title: string; count: number; created_at: string }>(sql`
      select id, title, count, created_at from learnings
      where status = 'proposed' and kind in ('gap', 'knowledge') and count >= 2
      order by count desc, created_at desc limit 3`),
      // Routine runs that left something for the owner and weren't opened (a follow-up handed back, suggestions, a
      // run that stopped for actions it wasn't allowed). Drafted posts already wait here as posts, and the daily
      // digest only retells this list, so neither counts again.
      db.execute<{ id: string; routine_id: string; name: string; report: string; at: string }>(sql`
      select rr.id, rr.routine_id, r.name, rr.report, coalesce(rr.finished_at, rr.started_at) as at
      from routine_runs rr join routines r on r.id = rr.routine_id
      where rr.outcome = 'needs_you' and rr.seen_at is null and rr.status = 'done' and r.built_in is null
        and rr.started_at > now() - make_interval(days => ${HANDED_OVER_DAYS})
        and not (rr.actions @> '[{"kind":"drafted"}]'::jsonb and not rr.actions @> '[{"kind":"suggested"}]'::jsonb)
      order by rr.started_at desc limit 20`),
    ])
  const approvedCount = new Map(approved.rows.map((r) => [r.kind, r.n]))

  const needs: TodayItem[] = [
    ...asks.rows.map((a) => askItem(a, approvedCount.get(a.kind) ?? 0)),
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
        more: [],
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
        more: [],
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
        more: [],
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
        more: [],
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
        more: [],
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
        more: [],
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
    ...stopped.rows.map(
      (r): TodayItem => ({
        id: `stopped:${r.id}`,
        kind: 'stopped',
        askKind: null,
        title: `A reply to ${r.name ?? 'a customer'} was stopped`,
        detail: r.original ? `“${r.original}”` : r.summary,
        amount: null,
        currency: null,
        risk: 'medium',
        dueAt: null,
        since: isoNow(r.at),
        action: r.conversation_id
          ? { do: 'open', href: `/inbox/${r.conversation_id}`, label: 'What happened' }
          : { do: 'looks_fine', what: 'stopped', id: r.id, label: 'Looks fine' },
        more: r.conversation_id ? [{ do: 'looks_fine', what: 'stopped', id: r.id, label: 'Looks fine' }] : [],
        heldFromGroup: null,
        href: r.conversation_id ? `/inbox/${r.conversation_id}` : null,
      }),
    ),
    ...flagged.rows
      .filter((f) => !handed.rows.some((h) => h.conversation_id === f.conversation_id))
      .map(
        (f): TodayItem => ({
          id: `flagged:${f.id}`,
          kind: 'flagged',
          askKind: null,
          title: `Check the chat with ${f.name ?? 'a customer'}`,
          detail: f.summary,
          amount: null,
          currency: null,
          risk: 'low',
          dueAt: null,
          since: isoNow(f.at),
          action: { do: 'open', href: `/inbox/${f.conversation_id}`, label: 'What happened' },
          more: [{ do: 'looks_fine', what: 'flagged', id: f.id, label: 'Looks fine' }],
          heldFromGroup: null,
          href: `/inbox/${f.conversation_id}`,
        }),
      ),
    ...gaps.rows.map(
      (g): TodayItem => ({
        id: `gap:${g.id}`,
        kind: 'gap',
        askKind: null,
        title: `“${g.title}”`,
        detail: `Asked ${g.count} times. Teach it the answer.`,
        amount: null,
        currency: null,
        risk: 'low',
        dueAt: null,
        since: isoNow(g.created_at),
        action: { do: 'open', href: '/agents/sales?tab=memory', label: 'Teach it' },
        more: [],
        heldFromGroup: null,
        href: null,
      }),
    ),
    ...runs.rows.map((r): TodayItem => {
      const href = `/routines/${r.routine_id}/runs/${r.id}`
      const said = plainText(r.report).split('\n')[0]?.slice(0, 120)
      return {
        id: `run:${r.id}`,
        kind: 'routine',
        askKind: null,
        title: said || `${r.name} left something for you`,
        detail: said ? r.name : null,
        amount: null,
        currency: null,
        risk: 'low',
        dueAt: null,
        since: isoNow(r.at),
        action: { do: 'open', href, label: 'Open' },
        more: [],
        heldFromGroup: null,
        href,
      }
    }),
  ]

  return rankToday(needs)
}

/** The shop's side of Home and the morning brief's lead: sold since yesterday, the whole list, demand, bookings, targets. */
export async function todayData(db: Db): Promise<TodayData> {
  const { currency } = await getWorkspace(db)
  const [needs, sold, targets] = await Promise.all([
    needsYou(db),
    db.execute<{ total: number; orders: number; week_ago: number }>(sql`
      select
        coalesce(sum(total) filter (where created_at > now() - interval '1 day' and currency = ${currency}), 0)::float as total,
        count(*) filter (where created_at > now() - interval '1 day')::int as orders,
        coalesce(sum(total) filter (where created_at > now() - interval '8 days'
          and created_at <= now() - interval '7 days' and currency = ${currency}), 0)::float as week_ago
      from orders where status <> 'cancelled' and created_at > now() - interval '8 days'`),
    listTargets(db),
  ])
  const s = sold.rows[0] ?? { total: 0, orders: 0, week_ago: 0 }
  return {
    sold: { total: s.total, orders: s.orders, weekAgo: s.week_ago, currency },
    needs,
    demand: await unmetDemand(db, DEMAND_DAYS),
    themes: await latestThemes(db),
    bookings: await bookingsToday(db),
    targets: targets.filter((t) => t.state === 'on-track' || t.state === 'behind'),
  } satisfies TodayData
}

/** Sold this calendar month in the shop's time zone, and the days left in it counting today. */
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
      more: [],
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
      more: [],
      heldFromGroup: null,
      href,
    },
  ]
}
