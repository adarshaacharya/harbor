import {
  type AgentIcon,
  AI_LIMIT_ALERTS,
  AI_USAGE_SOURCES,
  type AiMonthStatus,
  type AiUsageLine,
  type AiUsageModel,
  type AiUsageReport,
  type AiUsageSource,
  type AiUsageTop,
  type Channel,
  formatUsd,
  type UsageChannel,
  type UsageRange,
} from '@harbor/shared'
import { and, eq, inArray, type SQL, sql } from 'drizzle-orm'
import { type AiSettingsRow, clearAiSettingsCache, getAiSettings } from './ai.ts'
import { members } from './auth-schema.ts'
import type { Db } from './index.ts'
import { notifyUsers } from './notifications.ts'
import { getWorkspace } from './routing.ts'
import { aiSettings, aiUsage, conversations, inboxes } from './schema.ts'
import { requireShopId } from './tenant.ts'

export type AiUsageInsert = typeof aiUsage.$inferInsert

/**
 * Keeps recorded AI calls; a usage observation already kept (a retried export) is skipped. A call made in a chat
 * keeps that chat's channel, so its cost still counts for the channel after the chat is gone.
 */
export async function recordAiUsage(db: Db, rows: AiUsageInsert[]) {
  if (rows.length === 0) return
  const chats = [...new Set(rows.flatMap((r) => (r.conversationId && !r.channel ? [r.conversationId] : [])))]
  const channels = new Map<string, UsageChannel>()
  if (chats.length) {
    const found = await db
      .select({ id: conversations.id, channel: inboxes.channel })
      .from(conversations)
      .innerJoin(inboxes, eq(inboxes.id, conversations.inboxId))
      .where(inArray(conversations.id, chats))
    for (const c of found) channels.set(c.id, c.channel)
  }
  await db
    .insert(aiUsage)
    .values(
      rows.map((r) => ({
        ...r,
        channel: r.channel ?? (r.conversationId ? channels.get(r.conversationId) : null) ?? null,
      })),
    )
    .onConflictDoNothing()
}

// The owner's price for a model wins over the price list's estimate made when the call was recorded.
const withPrices = sql`with p as (select coalesce((select model_prices from ai_settings), '{}'::jsonb) as prices)`
const ownPrice = sql`p.prices -> (u.provider || '/' || u.model)`
const cost = sql`coalesce(
  (u.input_tokens * (${ownPrice} ->> 'input')::float8 + u.output_tokens * (${ownPrice} ->> 'output')::float8) / 1e6,
  u.cost_usd)`
// A call that used no tokens (cut off before the model answered) cost nothing, whatever the price list knows.
const unpriced = sql`(u.cost_usd is null and ${ownPrice} is null
  and coalesce(u.input_tokens, 0) + coalesce(u.output_tokens, 0) + coalesce(u.audio_seconds, 0) > 0)`

/**
 * What this model has cost per token in this shop's recent calls, input and output together, priced as on the bill
 * (the owner's price wins). Null before any priced call. For estimating a call before its own price is known.
 */
export async function recentModelRate(db: Db, provider: string, model: string): Promise<number | null> {
  const { rows } = await db.execute<{ rate: number | null }>(sql`
    ${withPrices}
    select (sum(${cost}) / nullif(sum(u.input_tokens + u.output_tokens), 0))::float8 as rate
    from (select * from ai_usage where provider = ${provider} and model = ${model} and cost_usd is not null
          order by created_at desc limit 50) u, p`)
  return rows[0]?.rate ?? null
}

/**
 * Which agent a recorded AI call (`ai_usage u`) is whose, as its key; empty for shop-wide work (search, trends).
 * Calls made as an agent the owner made are recorded as "agent.<key>" (see the AI usage exporter). The sales agent's
 * helpers (photos, checks, memory) count as its; routines, background jobs and owner chats are the operations agent's.
 */
export const usageAgentKey = sql`case
  when u.agent like 'agent.%' then substr(u.agent, 7)
  when u.agent in ('sales-agent', 'sales-draft', 'photo-reader', 'decisions', 'model-check')
    or (u.agent like 'copilot.%' and u.agent not in ('copilot.job-draft', 'copilot.setup', 'copilot.post'))
    or u.agent like 'quality.%' or (u.agent = 'observer' and u.source = 'helpers') then 'sales'
  -- Drafting a routine from the owner's words is owner-side work too.
  when u.agent in ('shop-assistant', 'routine-agent', 'background-job', 'copilot.job-draft', 'copilot.setup', 'copilot.post')
    or (u.agent = 'observer' and u.source = 'assistant') then 'assistant'
end`

/** Start of this month in the shop's time zone. */
const monthStart = (tz: string) => sql`(date_trunc('month', now() at time zone ${tz}) at time zone ${tz})`

/** Spend this month against the limit, and where the month ends at this pace. */
export async function aiMonthStatus(db: Db, settings?: AiSettingsRow): Promise<AiMonthStatus & { month: string }> {
  const s = settings ?? (await getAiSettings(db))
  const { timezone: tz } = await getWorkspace(db)
  const { rows } = await db.execute<{ spent: number; elapsed: number; days: number; month: string }>(sql`
    ${withPrices}, m as (select ${monthStart(tz)} as start)
    select
      coalesce((select sum(${cost}) from ai_usage u, p where u.created_at >= m.start), 0)::float8 as spent,
      (extract(epoch from now() - m.start) / extract(epoch from (m.start + interval '1 month') - m.start))::float8
        as elapsed,
      (extract(epoch from now() - m.start) / 86400)::float8 as days,
      to_char(now() at time zone ${tz}, 'YYYY-MM') as month
    from m`)
  const row = rows[0] ?? { spent: 0, elapsed: 1, days: 0, month: '' }
  const limit = s.monthlyLimit
  return {
    spent: row.spent,
    limit,
    forecast: row.days >= 2 && row.elapsed > 0 ? row.spent / row.elapsed : null,
    atLimit: s.atLimit,
    limitReplies: s.limitReplies,
    paused: limit !== null && s.atLimit === 'pause' && row.spent >= limit,
    chatLimit: s.chatDailyLimit,
    taskLimit: s.taskLimit,
    month: row.month,
  }
}

/** What the calls matching `where` (an ai_usage condition on `u`) cost this month, in the shop's time zone. */
export async function aiSpendThisMonth(db: Db, where: SQL) {
  const { timezone: tz } = await getWorkspace(db)
  const { rows } = await db.execute<{ spent: number }>(sql`
    ${withPrices}
    select coalesce(sum(${cost}), 0)::float8 as spent from ai_usage u, p
    where u.created_at >= ${monthStart(tz)} and ${where}`)
  return rows[0]?.spent ?? 0
}

/** What every AI call cost between two times, in US dollars, priced as on the bill: the Money page's AI expense. */
export async function aiSpendBetween(db: Db, from: Date, to: Date) {
  const { rows } = await db.execute<{ spent: number }>(sql`
    ${withPrices}
    select coalesce(sum(${cost}), 0)::float8 as spent from ai_usage u, p
    where u.created_at >= ${from} and u.created_at < ${to}`)
  return rows[0]?.spent ?? 0
}

const limitCache = new Map<string, { status: AiMonthStatus; at: number }>()
const LIMIT_CACHE_MS = 60_000

/** The month's status for the worker's hot paths, per shop; at most a minute old. */
export async function aiLimitCached(db: Db) {
  const shop = requireShopId()
  const hit = limitCache.get(shop)
  if (hit && Date.now() - hit.at <= LIMIT_CACHE_MS) return hit.status
  const status = await aiMonthStatus(db)
  limitCache.set(shop, { status, at: Date.now() })
  return status
}

/** Call after the limit changes, so this process sees it at once. */
export function clearAiLimitCache() {
  limitCache.clear()
}

/** The limit levels (50, 80, 100%) this much spend has passed. */
const passedLevels = (spent: number, limit: number) => AI_LIMIT_ALERTS.filter((l) => spent >= (limit * l) / 100)

/**
 * Saves the limit. Levels the new limit is already past count as sent, so raising or lowering it mid-month
 * doesn't set off alerts for spend that already happened.
 */
export async function saveAiLimit(
  db: Db,
  values: Pick<AiSettingsRow, 'monthlyLimit' | 'atLimit' | 'limitReplies'> & {
    chatDailyLimit?: number | null
    taskLimit?: number | null
  },
) {
  const status = await aiMonthStatus(db)
  const sent = values.monthlyLimit ? passedLevels(status.spent, values.monthlyLimit) : []
  await getAiSettings(db)
  await db.update(aiSettings).set({ ...values, usageAlerts: { month: status.month, sent } })
  clearAiSettingsCache()
  clearAiLimitCache()
}

/**
 * The chat's AI spend in the last 24 hours when it has reached the shop's per-chat cap, or null while it's under
 * it (or there is no cap). Stops one stuck loop or abusive chat from running up the month's bill.
 */
export async function chatOverLimit(db: Db, conversationId: string): Promise<{ spent: number; limit: number } | null> {
  const { chatDailyLimit: limit } = await getAiSettings(db)
  if (limit === null || limit === undefined) return null
  const { rows } = await db.execute<{ spent: number }>(sql`
    ${withPrices}
    select coalesce(sum(${cost}), 0)::float8 as spent from ai_usage u, p
    where u.conversation_id = ${conversationId} and u.created_at > now() - interval '24 hours'`)
  const spent = rows[0]?.spent ?? 0
  return spent >= limit ? { spent, limit } : null
}

/**
 * Tells the owners and admins when this month's spend passes 50%, 80% and 100% of the limit, once each. The
 * claim on the settings row makes sure only one process sends it.
 */
export async function checkUsageAlerts(db: Db) {
  const s = await getAiSettings(db)
  if (!s.monthlyLimit) return
  const status = await aiMonthStatus(db, s)
  const sent = s.usageAlerts?.month === status.month ? s.usageAlerts.sent : []
  const due = passedLevels(status.spent, s.monthlyLimit).filter((l) => !sent.includes(l))
  const level = due.at(-1)
  if (!level) return
  const claimed = await db
    .update(aiSettings)
    .set({ usageAlerts: { month: status.month, sent: [...sent, ...due] } })
    .where(
      sql`${aiSettings.usageAlerts} is not distinct from ${s.usageAlerts ? JSON.stringify(s.usageAlerts) : null}::jsonb`,
    )
    .returning({ shopId: aiSettings.shopId })
  if (claimed.length === 0) return
  clearAiLimitCache()

  const spend = `${formatUsd(status.spent)} of your ${formatUsd(s.monthlyLimit)} monthly limit`
  let body: string
  if (level < 100) {
    const pace = status.forecast ? ` At this pace the month ends near ${formatUsd(status.forecast)}.` : ''
    body = `AI spend is at ${level}% of the limit\n${spend} so far.${pace}`
  } else if (s.atLimit === 'pause') {
    const replies =
      s.limitReplies === 'handover'
        ? 'New customer messages go to your team instead of the AI.'
        : 'The AI keeps answering customers.'
    body = `AI spend reached the monthly limit\n${spend}. Routines, follow-ups, memory and search indexing are paused until next month or until you raise the limit. ${replies}`
  } else {
    body = `AI spend reached the monthly limit\n${spend}. Nothing was paused: the limit only warns.`
  }
  const team = await db
    .select({ id: members.userId })
    .from(members)
    .where(and(eq(members.organizationId, requireShopId()), inArray(members.role, ['owner', 'admin'])))
  await notifyUsers(
    db,
    team.map((m) => m.id),
    { kind: 'usage', actorType: 'system', body },
  )
}

/** What the helper agents' calls were, by the agent (and task) recorded. */
const HELPER_LABELS: Record<string, string> = {
  'sales-draft': 'Reply drafts and tests',
  'comment-reply': 'Comment replies',
  'model-check': 'Model checks',
  'photo-reader': 'Reading photos',
  'decisions.jev': 'Decisions · Jev',
  'decisions.model': 'Decisions · your model',
  'copilot.summary': 'Chat summaries',
  'copilot.rewrite': 'Rewrites',
  'copilot.memory': 'Customer memory',
  'copilot.agent-memory': 'Agent memory',
  'copilot.guardrail': 'Guardrail checks',
  'copilot.practice': 'Practice chats',
  'copilot.practice-judge': 'Practice chats',
  'copilot.quality': 'Quality checks',
  'quality.jev': 'Quality checks',
  'connector-check.jev': 'Safety checks',
  'routine-check.jev': 'Safety checks',
  'skill-check.jev': 'Safety checks',
  'copilot.skill-checks': 'Skill suggestions',
  'copilot.skill-rule': 'Skill suggestions',
  observer: 'Chat memory',
}

/** What the search and voice calls were. */
const SEARCH_LABELS: Record<string, string> = {
  search: 'Searches by meaning',
  'search-indexing': 'Search indexing',
  'search-check': 'Search setup checks',
  voice: 'Voice notes',
}

type Bounds = { from: string; to: string; fromTs: string; toTs: string }

/** The range's first and last day in the shop's time zone, and the instants they start and end. */
async function rangeBounds(db: Db, range: UsageRange, tz: string): Promise<Bounds> {
  const today = sql`date_trunc('day', now() at time zone ${tz})`
  const month = sql`date_trunc('month', now() at time zone ${tz})`
  const [start, end] =
    range === 'month'
      ? [month, sql`${today} + interval '1 day'`]
      : range === 'last-month'
        ? [sql`${month} - interval '1 month'`, month]
        : [sql`${today} - interval '29 days'`, sql`${today} + interval '1 day'`]
  const { rows } = await db.execute<{ from: string; to: string; from_ts: string; to_ts: string }>(sql`
    select to_char((${start}), 'YYYY-MM-DD') as "from",
      to_char((${end}) - interval '1 day', 'YYYY-MM-DD') as "to",
      ((${start}) at time zone ${tz})::text as from_ts,
      ((${end}) at time zone ${tz})::text as to_ts`)
  const row = rows[0]
  if (!row) throw new Error('Could not work out the date range')
  return { from: row.from, to: row.to, fromTs: row.from_ts, toTs: row.to_ts }
}

const days = (from: string, to: string) => {
  const out: string[] = []
  for (let d = new Date(`${from}T00:00:00Z`); d <= new Date(`${to}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) {
    out.push(d.toISOString().slice(0, 10))
  }
  return out
}

/** Spend, calls and tokens over a range: by day, by what it was for, channel, agent and model, and against results. */
export async function aiUsageReport(db: Db, range: UsageRange): Promise<AiUsageReport> {
  const settings = await getAiSettings(db)
  const { timezone: tz, currency } = await getWorkspace(db)
  const b = await rangeBounds(db, range, tz)
  const inRange = sql`u.created_at >= ${b.fromTs}::timestamptz and u.created_at < ${b.toTs}::timestamptz`

  const [totals, daily, lines, models, channels, agentLines, orders, topChats, topRuns, month] = await Promise.all([
    db.execute<{ cost: number; calls: number; input: number; cached: number; output: number; unpriced: number }>(sql`
      ${withPrices}
      select coalesce(sum(${cost}), 0)::float8 as cost, count(*)::int as calls,
        coalesce(sum(u.input_tokens), 0)::float8 as input, coalesce(sum(u.cached_tokens), 0)::float8 as cached,
        coalesce(sum(u.output_tokens), 0)::float8 as output,
        (count(*) filter (where ${unpriced}))::int as unpriced
      from ai_usage u, p where ${inRange}`),
    db.execute<{
      day: string
      source: AiUsageSource
      model: string
      channel: string
      agent: string
      cost: number
      calls: number
      input: number
      cached: number
    }>(sql`
      ${withPrices}
      select to_char(u.created_at at time zone ${tz}, 'YYYY-MM-DD') as day, u.source,
        u.provider || '/' || u.model as model, coalesce(u.channel, 'none') as channel,
        coalesce(${usageAgentKey}, 'none') as agent, coalesce(sum(${cost}), 0)::float8 as cost, count(*)::int as calls,
        coalesce(sum(u.input_tokens), 0)::float8 as input, coalesce(sum(u.cached_tokens), 0)::float8 as cached
      from ai_usage u, p where ${inRange} group by 1, 2, 3, 4, 5`),
    db.execute<{
      source: AiUsageSource
      routine_id: string | null
      routine_name: string | null
      user_id: string | null
      user_name: string | null
      agent: string
      calls: number
      tokens: number
      cost: number
    }>(sql`
      ${withPrices}
      select u.source, coalesce(r.id, gr.id)::text as routine_id, coalesce(r.name, gr.name) as routine_name,
        u.user_id, us.name as user_name,
        -- Decisions show which model made them: Jev (TypeSafe's, directly or through a gateway) or a chat model.
        case when u.agent in ('decisions', 'copilot.decisions')
          then case when u.model ~ 'jev' then 'decisions.jev' else 'decisions.model' end
          else u.agent end as agent,
        count(*)::int as calls,
        coalesce(sum(u.input_tokens + u.output_tokens), 0)::float8 as tokens,
        coalesce(sum(${cost}), 0)::float8 as cost
      from ai_usage u cross join p
      left join routines r on r.id = u.routine_id
      left join goals g on g.id = u.goal_id
      left join routines gr on gr.id = g.routine_id
      left join users us on us.id = u.user_id
      where ${inRange}
      group by 1, 2, 3, 4, 5, 6`),
    db.execute<{
      provider: string
      model: string
      calls: number
      input: number
      output: number
      audio: number
      cost: number | null
      unpriced: number
    }>(sql`
      ${withPrices}
      select u.provider, u.model, count(*)::int as calls,
        coalesce(sum(u.input_tokens), 0)::float8 as input, coalesce(sum(u.output_tokens), 0)::float8 as output,
        coalesce(sum(u.audio_seconds), 0)::float8 as audio,
        sum(${cost})::float8 as cost, (count(*) filter (where ${unpriced}))::int as unpriced
      from ai_usage u, p where ${inRange}
      group by 1, 2 order by sum(${cost}) desc nulls last, count(*) desc`),
    db.execute<{ channel: UsageChannel | null; cost: number; calls: number; chats: number }>(sql`
      ${withPrices}
      select u.channel, coalesce(sum(${cost}), 0)::float8 as cost, count(*)::int as calls,
        count(distinct u.conversation_id)::int as chats
      from ai_usage u, p where ${inRange}
      group by 1 order by 2 desc`),
    db.execute<{ key: string | null; name: string | null; icon: AgentIcon | null; cost: number; calls: number }>(sql`
      ${withPrices}
      select k.key, a.name, a.icon, k.cost, k.calls
      from (
        select ${usageAgentKey} as key, coalesce(sum(${cost}), 0)::float8 as cost, count(*)::int as calls
        from ai_usage u, p where ${inRange} group by 1
      ) k
      left join agents a on a.key = k.key
      order by k.cost desc`),
    // The orders the AI took, as Review and Home count them: made by the AI and not cancelled.
    db.execute<{ currency: string; orders: number; total: number }>(sql`
      select o.currency, count(*)::int as orders, coalesce(sum(o.total), 0)::float8 as total
      from orders o
      where o.created_by = 'ai' and o.status <> 'cancelled'
        and o.created_at >= ${b.fromTs}::timestamptz and o.created_at < ${b.toTs}::timestamptz
      group by 1`),
    db.execute<{
      id: string
      name: string | null
      channel: Channel | null
      cost: number
      calls: number
      at: string
    }>(sql`
      ${withPrices}
      select c.id::text, coalesce(ct.name, ct.phone, ct.email) as name, i.channel,
        coalesce(sum(${cost}), 0)::float8 as cost, count(*)::int as calls, to_char(max(u.created_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as at
      from ai_usage u cross join p
      join conversations c on c.id = u.conversation_id
      left join contacts ct on ct.id = c.contact_id
      left join inboxes i on i.id = c.inbox_id
      where ${inRange}
      group by 1, 2, 3 order by 4 desc limit ${TOP}`),
    db.execute<{ id: string; routine_id: string; name: string; cost: number; calls: number; at: string }>(sql`
      ${withPrices}
      select rr.id::text, rr.routine_id::text, r.name,
        coalesce(sum(${cost}), 0)::float8 as cost, count(*)::int as calls, to_char(rr.started_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as at
      from ai_usage u cross join p
      join routine_runs rr on rr.ai_trace_id = u.trace_id
      join routines r on r.id = rr.routine_id
      where ${inRange} and u.trace_id is not null
      group by 1, 2, 3, rr.started_at order by 4 desc limit ${TOP}`),
    aiMonthStatus(db, settings),
  ])

  type Day = Omit<AiUsageReport['daily'][number], 'date'>
  const byDay = new Map<string, Day>()
  const emptyDay = (): Day => ({
    sources: {},
    models: {},
    channels: {},
    agents: {},
    calls: 0,
    inputTokens: 0,
    cachedTokens: 0,
  })
  for (const r of daily.rows) {
    const d = byDay.get(r.day) ?? emptyDay()
    d.sources[r.source] = (d.sources[r.source] ?? 0) + r.cost
    d.models[r.model] = (d.models[r.model] ?? 0) + r.cost
    d.channels[r.channel] = (d.channels[r.channel] ?? 0) + r.cost
    d.agents[r.agent] = (d.agents[r.agent] ?? 0) + r.cost
    d.calls += r.calls
    d.inputTokens += r.input
    d.cachedTokens += r.cached
    byDay.set(r.day, d)
  }

  // Each source split one level further: routines and follow-ups by routine, the assistant by teammate,
  // the helpers and search & voice notes by what they did. Customer chats stay one line.
  const sources = new Map<AiUsageSource, AiUsageLine & { source: AiUsageSource; items: Map<string, AiUsageLine> }>()
  for (const r of lines.rows) {
    const line = sources.get(r.source) ?? {
      source: r.source,
      key: r.source,
      label: AI_USAGE_SOURCES[r.source] ?? r.source,
      cost: 0,
      calls: 0,
      tokens: 0,
      items: new Map(),
    }
    line.cost += r.cost
    line.calls += r.calls
    line.tokens += r.tokens
    const item =
      r.source === 'routine' || r.source === 'follow_up'
        ? r.routine_id
          ? { key: r.routine_id, label: r.routine_name ?? 'Routine' }
          : { key: 'none', label: r.source === 'routine' ? 'Deleted routines' : 'Goals from chats' }
        : r.source === 'assistant' || r.source === 'job'
          ? { key: r.user_id ?? 'none', label: r.user_name ?? 'Former teammate' }
          : r.source === 'helpers' || r.source === 'search'
            ? { key: r.agent, label: (r.source === 'helpers' ? HELPER_LABELS : SEARCH_LABELS)[r.agent] ?? 'Other' }
            : null
    if (item) {
      const it = line.items.get(item.key) ?? { ...item, cost: 0, calls: 0, tokens: 0 }
      it.cost += r.cost
      it.calls += r.calls
      it.tokens += r.tokens
      line.items.set(item.key, it)
    }
    sources.set(r.source, line)
  }

  // Customer chats only: test chats cost money but take no orders.
  const live = channels.rows.filter((c) => c.channel && c.channel !== 'test')
  const top: AiUsageTop[] = [
    ...topChats.rows.map((r): AiUsageTop => ({ kind: 'chat', ...r, name: r.name ?? 'Customer' })),
    ...topRuns.rows.map(({ routine_id, ...r }): AiUsageTop => ({ kind: 'run', ...r, routineId: routine_id })),
  ]
    .sort((x, y) => y.cost - x.cost)
    .slice(0, TOP)

  const t = totals.rows[0] ?? { cost: 0, calls: 0, input: 0, cached: 0, output: 0, unpriced: 0 }
  const { month: _month, ...monthStatus } = month
  return {
    range,
    from: b.from,
    to: b.to,
    total: {
      cost: t.cost,
      calls: t.calls,
      inputTokens: t.input,
      cachedTokens: t.cached,
      outputTokens: t.output,
      unpricedCalls: t.unpriced,
    },
    daily: days(b.from, b.to).map((date) => ({ date, ...(byDay.get(date) ?? emptyDay()) })),
    sources: (Object.keys(AI_USAGE_SOURCES) as AiUsageSource[]).flatMap((key) => {
      const line = sources.get(key)
      if (!line) return []
      return [{ ...line, items: [...line.items.values()].sort((x, y) => y.cost - x.cost || y.calls - x.calls) }]
    }),
    models: models.rows.map(
      (m): AiUsageModel => ({
        provider: m.provider,
        model: m.model,
        calls: m.calls,
        inputTokens: m.input,
        outputTokens: m.output,
        audioSeconds: m.audio,
        cost: m.cost,
        price: settings.modelPrices[`${m.provider}/${m.model}`] ?? null,
        unpriced: m.unpriced,
      }),
    ),
    channels: channels.rows,
    agents: agentLines.rows.map((a) => ({
      key: a.key,
      name: a.key === null ? 'Shop-wide' : (a.name ?? 'Removed agent'),
      icon: a.icon,
      cost: a.cost,
      calls: a.calls,
    })),
    results: {
      chatCost: live.reduce((n, c) => n + c.cost, 0),
      chats: live.reduce((n, c) => n + c.chats, 0),
      aiOrders: orders.rows.reduce((n, o) => n + o.orders, 0),
      sales: Object.fromEntries(orders.rows.map((o) => [o.currency, o.total])),
      currency,
    },
    top,
    month: monthStatus,
  }
}

/** The most expensive chats and routine runs a report lists. */
const TOP = 8

/** The range's AI calls a day at a time, by what they were for, agent, channel and model: the usage download. */
export async function aiUsageRows(db: Db, range: UsageRange) {
  const { timezone: tz } = await getWorkspace(db)
  const b = await rangeBounds(db, range, tz)
  const { rows } = await db.execute<{
    day: string
    source: AiUsageSource
    agent: string | null
    channel: UsageChannel | null
    provider: string
    model: string
    calls: number
    input: number
    cached: number
    output: number
    audio: number
    cost: number
  }>(sql`
    ${withPrices}
    select to_char(u.created_at at time zone ${tz}, 'YYYY-MM-DD') as day, u.source,
      coalesce(a.name, k.key) as agent, u.channel, u.provider, u.model, count(*)::int as calls,
      sum(u.input_tokens)::float8 as input, sum(u.cached_tokens)::float8 as cached,
      sum(u.output_tokens)::float8 as output, sum(u.audio_seconds)::float8 as audio,
      coalesce(sum(${cost}), 0)::float8 as cost
    from ai_usage u cross join p
    cross join lateral (select ${usageAgentKey} as key) k
    left join agents a on a.key = k.key
    where u.created_at >= ${b.fromTs}::timestamptz and u.created_at < ${b.toTs}::timestamptz
    group by 1, 2, 3, 4, 5, 6 order by 1, 12 desc`)
  return { from: b.from, to: b.to, rows }
}

/** What each routine run's AI calls cost, by the run's trace. */
export async function costByTrace(db: Db, traceIds: string[]) {
  const out = new Map<string, number>()
  if (traceIds.length === 0) return out
  const { rows } = await db.execute<{ trace_id: string; cost: number | null }>(sql`
    ${withPrices}
    select u.trace_id, sum(${cost})::float8 as cost
    from ai_usage u, p
    where u.trace_id in (${sql.join(
      traceIds.map((id) => sql`${id}`),
      sql`, `,
    )})
    group by 1`)
  for (const r of rows) if (r.cost !== null) out.set(r.trace_id, r.cost)
  return out
}
