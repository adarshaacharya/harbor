import {
  addAgentTests,
  addRoutineFromTemplate,
  agentDownload,
  agentFlags,
  agentNote,
  agentPrompt,
  agentTestsPass,
  checkAgentSteps,
  copyAgentTo,
  findTemplate,
  freeAgentName,
  importAgent,
  linesOfRules,
  listAppChats,
  proposeSetup,
  questionsAsked,
  readAgentFile,
  readRules,
  SkillFileError,
  testsMeetGoLive,
} from '@harbor/ai'
import {
  type AgentRow,
  agentSpend,
  aiMonthStatus,
  aiSettings,
  clearAiSettingsCache,
  contacts,
  createAgent,
  type Db,
  deleteAgent,
  getAgent,
  getAgents,
  getAgentTrials,
  getAiSettings,
  getWorkspace,
  inArray,
  knowledgeSources,
  playbooks,
  raiseTrialShare,
  requireShopId,
  routines,
  runningAgentTrial,
  saveAgent,
  sql,
  startAgentTrial,
  stopAgentTrial,
  TrialError,
  useAgentTrial,
} from '@harbor/db'
import { log } from '@harbor/log'
import {
  type AgentActivityItem,
  type AgentActivityPage,
  type AgentFileRead,
  type AgentId,
  type AgentSummary,
  type AgentsKnows,
  type AgentsOverview,
  type AiActivityKind,
  agentActivityParams,
  agentFile,
  agentHandOver,
  agentMemoryBody,
  agentSteps,
  applySetupBody,
  CHANNELS,
  type CopiedToShop,
  copyToShopBody,
  createAgentBody,
  createFromRulesBody,
  importAgentBody,
  KNOWLEDGE_FILE_TYPES,
  MAX_AGENT_STEPS,
  MAX_KNOWLEDGE_FILE_BYTES,
  pauseAgentBody,
  type RulesReading,
  readRulesBody,
  SKILL_FILE_MAX_BYTES,
  setupAnswersBody,
  startTrialBody,
  updateAgentBody,
  updateTrialBody,
} from '@harbor/shared'
import { zValidator } from '@hono/zod-validator'
import { type Context, Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import type { AuthEnv } from '../auth.ts'
import { can, editableShop } from '../authorize.ts'
import { fileText, SourceError, saveKnowledge } from '../knowledge-files.ts'
import { markTailored } from './onboarding.ts'

const CHANNEL_NAMES: Record<(typeof CHANNELS)[number], string> = {
  whatsapp: 'WhatsApp',
  instagram: 'Instagram',
  messenger: 'Messenger',
  email: 'Email',
  widget: 'Website chat',
}

const DAY_MS = 24 * 60 * 60 * 1000
/** How long a "Check first" run is reused, e.g. by starting a trial with the same words. */
const CHECK_KEEP_MS = 30 * 60 * 1000

/** Each AI activity as a few words before its summary. */
const DID: Record<AiActivityKind, string> = {
  replied: 'Replied',
  drafted: 'Drafted a reply',
  nudged: 'Followed up',
  quiet: 'Stayed quiet',
  handed_over: 'Handed to you',
  reply_stopped: 'A check stopped a reply',
  order_placed: 'Placed an order',
  payment_link: 'Sent a payment link',
  follow_up: 'Planned a follow-up',
  draft_approved: 'You sent its draft',
  draft_edited: 'You edited its draft',
  draft_rejected: 'You threw away its draft',
  return: 'Return',
  order_changed: 'Order',
}

const _n = (rows: unknown[], key = 'n') => Number((rows[0] as Record<string, unknown> | undefined)?.[key] ?? 0)
const plural = (count: number, one: string, many = `${one}s`) =>
  `${count.toLocaleString('en')} ${count === 1 ? one : many}`

/**
 * The Agents page: each agent's status, where it works, its last 7 days and its cost this month, added up from
 * what is already recorded (AI activity, assistant chats, routine runs, AI usage). Owners and admins.
 */
export function agentRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()

  /**
   * One page of what an agent did, newest first, older than `before`: the sales agent's AI activity; the viewer's
   * chats and the jobs for others. One extra row is read to know whether there's more.
   */
  const recent = async (id: AgentId, userId: string, limit: number, before?: string): Promise<AgentActivityPage> => {
    const older = (col: ReturnType<typeof sql>) => (before ? sql`and ${col} < ${before}::timestamptz` : sql``)
    const take = limit + 1
    let items: AgentActivityItem[] = []
    if (id === 'sales') {
      const { rows } = await db.execute<{
        id: string
        at: Date
        kind: AiActivityKind
        summary: string
        conversation_id: string | null
        name: string | null
      }>(sql`
        select a.id, a.created_at as at, a.kind, a.summary, a.conversation_id, ct.name
        from ai_activity a left join conversations cv on cv.id = a.conversation_id left join contacts ct on ct.id = cv.contact_id
        where true ${older(sql`a.created_at`)}
        order by a.created_at desc limit ${take}`)
      items = rows.map((r) => ({
        id: r.id,
        at: new Date(r.at).toISOString(),
        text: `${r.name ? `${r.name} · ` : ''}${DID[r.kind]}: ${r.summary.replace(/\s+/g, ' ')}`,
        link: r.conversation_id ? `/inbox/${r.conversation_id}` : null,
      }))
    } else {
      // The viewer's own chats with it (teammates' questions are theirs) and the routines it ran.
      const [chats, runs] = await Promise.all([
        listAppChats({ userId, agentKey: id, before: before ? new Date(before) : undefined, limit: take }).then(
          (list) => ({ rows: list.map((r) => ({ id: r.id, at: r.updatedAt, title: r.title })) }),
        ),
        db.execute<{ id: string; at: Date; name: string; status: string; error: string | null }>(sql`
          select r.id, r.started_at as at, ro.name, r.status, r.error
          from routine_runs r join routines ro on ro.id = r.routine_id
          where ro.agent_key = ${id} ${older(sql`r.started_at`)}
          order by r.started_at desc limit ${take}`),
      ])
      items = [
        ...chats.rows.map((r) => ({
          id: r.id,
          at: new Date(r.at).toISOString(),
          text: `You asked: ${r.title || 'a question'}`,
          link: null,
        })),
        ...runs.rows.map((r) => ({
          id: r.id,
          at: new Date(r.at).toISOString(),
          text: `Routine · ${r.name}: ${r.status === 'failed' ? `failed${r.error ? ` (${r.error.slice(0, 80)})` : ''}` : r.status === 'running' ? 'running' : 'done'}`,
          link: '/routines',
        })),
      ]
        .sort((a, b) => b.at.localeCompare(a.at))
        .slice(0, take)
    }
    const page = items.slice(0, limit)
    return { items: page, next: items.length > limit ? (page.at(-1)?.at ?? null) : null }
  }

  app.get('/', can('read', 'Workspace'), async (c) => {
    const week = sql`created_at > now() - interval '7 days'`
    const [channels, sales, waiting, jobs, runs, teamChats] = await Promise.all([
      db.execute(sql`select distinct channel from inboxes where ai_enabled`),
      db.execute(sql`select
        count(*) filter (where kind in ('replied', 'nudged'))::int as replies,
        count(*) filter (where kind = 'order_placed')::int as orders,
        count(*) filter (where kind = 'handed_over')::int as handed,
        count(distinct conversation_id) filter (where kind in ('replied', 'nudged'))::int as chats,
        count(distinct conversation_id) filter (where kind = 'handed_over')::int as handed_chats,
        count(*) filter (where kind = 'draft_approved')::int as drafts_as_written,
        count(*) filter (where kind in ('draft_approved', 'draft_edited', 'draft_rejected'))::int as drafts
        from ai_activity where ${week}`),
      db.execute(sql`select
        (select count(*)::int from conversations where status = 'pending') as waiting,
        (select count(*)::int from learnings where status = 'proposed') as to_review,
        (select count(*)::int from approvals where status = 'pending') as approvals,
        (select count(*)::int from chat_reviews where flagged and verdict is null and signals <> '{}'::jsonb
          and created_at > now() - interval '7 days') as to_check`),
      db.execute<{ agent_key: string; on_count: number }>(
        sql`select agent_key, count(*) filter (where enabled)::int as on_count from routines group by agent_key`,
      ),
      db.execute<{ agent_key: string; n: number; failed: number }>(sql`select ro.agent_key, count(*)::int as n,
        count(*) filter (where r.status = 'failed')::int as failed
        from routine_runs r join routines ro on ro.id = r.routine_id
        where r.started_at > now() - interval '7 days' group by ro.agent_key`),
      // Chats with the team's agents in the last 15 days (the chart), from the assistant's memory.
      listAppChats({ since: new Date(Date.now() - 15 * DAY_MS), limit: 10_000 }),
    ])
    const weekAgo = new Date(Date.now() - 7 * DAY_MS)
    // Channel types, not account names: "WhatsApp, Website chat".
    const names = CHANNELS.filter((ch) => channels.rows.some((r) => (r as { channel: string }).channel === ch)).map(
      (ch) => CHANNEL_NAMES[ch],
    )
    const s = sales.rows[0] as {
      replies: number
      orders: number
      handed: number
      chats: number
      handed_chats: number
      drafts_as_written: number
      drafts: number
    }
    const w = waiting.rows[0] as { waiting: number; to_review: number; approvals: number; to_check: number }
    const alone = s.chats ? Math.round((100 * Math.max(0, s.chats - s.handed_chats)) / s.chats) : null
    const by = <T extends { agent_key: string }>(list: T[], key: string) => list.find((r) => r.agent_key === key)
    const settings = await getAiSettings(db)
    const shopLimitUsd = settings.monthlyLimit
    // The last 14 days in the shop's time zone, oldest first.
    const { timezone: tz } = await getWorkspace(db)
    const today = sql`(now() at time zone ${tz})::date`
    const localDay = (col: ReturnType<typeof sql>) => sql`to_char((${col} at time zone ${tz})::date, 'YYYY-MM-DD')`
    const [dayRows, salesDays, runDays, busy] = await Promise.all([
      db.execute<{ day: string }>(
        sql`select to_char(d::date, 'YYYY-MM-DD') as day from generate_series(${today} - 13, ${today}, '1 day') d`,
      ),
      db.execute<{ day: string; replied: number; handed: number }>(sql`
        select ${localDay(sql`created_at`)} as day,
          count(*) filter (where kind in ('replied', 'nudged'))::int as replied,
          count(*) filter (where kind = 'handed_over')::int as handed
        from ai_activity where created_at > now() - interval '15 days' group by 1`),
      db.execute<{ agent_key: string; day: string; done: number; failed: number }>(sql`
        select ro.agent_key, ${localDay(sql`r.started_at`)} as day,
          count(*) filter (where r.status in ('done', 'quiet'))::int as done,
          count(*) filter (where r.status = 'failed')::int as failed
        from routine_runs r join routines ro on ro.id = r.routine_id
        where r.started_at > now() - interval '15 days' group by 1, 2`),
      // Working now: the sales agent did something in the last 2 minutes; a job of an agent is running.
      db.execute<{ agent_key: string }>(sql`
        select 'sales' as agent_key where exists (select 1 from ai_activity where created_at > now() - interval '2 minutes')
        union select ro.agent_key from routine_runs r join routines ro on ro.id = r.routine_id
        where r.status = 'running' and r.started_at > now() - interval '15 minutes'`),
    ])
    const days = dayRows.rows.map((r) => r.day)
    // A chat's day in the shop's time zone, as YYYY-MM-DD.
    const dayIn = (at: Date) =>
      new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at)
    const isBusy = (key: string) => busy.rows.some((r) => r.agent_key === key)
    const teamDays = (key: string) =>
      days.map((date) => {
        const run = runDays.rows.find((r) => r.agent_key === key && r.day === date)
        const chats = teamChats.filter((c) => c.agentKey === key && dayIn(c.updatedAt) === date).length
        return { date, values: { done: run?.done ?? 0, failed: run?.failed ?? 0, chats } }
      })
    const rows = await getAgents(db)
    // The customers each draft is tried with, by name.
    const testerIds = [...new Set(rows.flatMap((r) => r.testers))]
    const testerNames = new Map(
      testerIds.length
        ? (
            await db
              .select({ id: contacts.id, name: contacts.name })
              .from(contacts)
              .where(inArray(contacts.id, testerIds))
          ).map((c) => [c.id, c.name])
        : [],
    )
    // The rules each agent was made from ("Bring your rules"), by title.
    const sourceIds = [...new Set(rows.flatMap((r) => (r.madeFromId ? [r.madeFromId] : [])))]
    const sources = new Map(
      sourceIds.length
        ? (
            await db
              .select({ id: knowledgeSources.id, title: knowledgeSources.title })
              .from(knowledgeSources)
              .where(inArray(knowledgeSources.id, sourceIds))
          ).map((k) => [k.id, k.title])
        : [],
    )
    const own = (r: AgentRow) => {
      return {
        id: r.key,
        name: r.name,
        icon: r.icon,
        job: r.job,
        kind: r.kind,
        builtIn: r.builtIn,
        steps: r.steps,
        handOver: r.handOver,
        madeFrom:
          r.madeFromId && sources.has(r.madeFromId)
            ? { id: r.madeFromId, title: sources.get(r.madeFromId) ?? '' }
            : null,
        importedFrom: r.importedFrom,
        topics: r.topics,
        neverRules: r.neverRules,
        status: r.status,
        toolGroups: r.toolGroups,
        testers: r.testers.map((id) => ({ id, name: testerNames.get(id) ?? null })),
        model: r.model,
        cheapModel: r.cheapModel,
        monthlyLimitUsd: r.monthlyLimit,
      }
    }
    const salesRow = rows.find((a) => a.key === 'sales')
    if (!salesRow) throw new Error('sales agent missing')
    // Agents that work for the team (the operations agent and any the owner made): chats with them and their jobs.
    const forTeam = async (r: AgentRow): Promise<AgentSummary> => {
      const builtIn = r.key === 'assistant'
      // Questions this week in any chat with it (Ask, Telegram, outside agents), from its memory.
      const asked = await questionsAsked(r.key, weekAgo)
      const ran = by(runs.rows, r.key)
      const jobsOn = by(jobs.rows, r.key)?.on_count ?? 0
      const failed = ran?.failed ?? 0
      return {
        ...own(r),
        working: isBusy(r.key),
        days: teamDays(r.key),
        on: true,
        paused: false,
        shopLimitUsd,
        stats: [
          { label: 'Questions', value: asked.toLocaleString('en') },
          { label: 'Job runs', value: (ran?.n ?? 0).toLocaleString('en') },
          { label: 'Failed runs', value: failed.toLocaleString('en') },
        ],
        needs: failed ? [{ label: `${plural(failed, 'job')} failed`, link: '/routines' }] : [],
        where: [builtIn ? 'Ask, Telegram' : 'Ask', jobsOn ? plural(jobsOn, 'job') : ''].filter(Boolean).join(' · '),
        week: [plural(asked, 'question'), ran?.n ? plural(ran.n, 'job run') : '', failed ? `${failed} failed` : '']
          .filter(Boolean)
          .join(' · '),
        costUsd: await agentSpend(db, r.key),
      }
    }
    const agents: AgentSummary[] = [
      {
        ...own(salesRow),
        working: isBusy('sales'),
        days: days.map((date) => {
          const d = salesDays.rows.find((r) => r.day === date)
          return { date, values: { replied: d?.replied ?? 0, handed: d?.handed ?? 0 } }
        }),
        on: settings.enabled && names.length > 0,
        paused: !settings.enabled,
        shopLimitUsd,
        stats: [
          { label: 'Replies', value: s.replies.toLocaleString('en') },
          { label: 'Orders', value: s.orders.toLocaleString('en') },
          { label: 'Handled alone', value: alone === null ? '–' : `${alone}%` },
          { label: 'Handed to you', value: s.handed.toLocaleString('en') },
          // With replies held as drafts (Minimal's signal): how often a teammate sent one as written.
          ...(s.drafts
            ? [{ label: 'Drafts sent as written', value: `${Math.round((100 * s.drafts_as_written) / s.drafts)}%` }]
            : []),
        ],
        needs: [
          ...(w.waiting ? [{ label: `${plural(w.waiting, 'chat')} waiting for you`, link: '/inbox' }] : []),
          ...(w.approvals ? [{ label: `${plural(w.approvals, 'thing')} to approve`, link: '/inbox' }] : []),
          // Chats a quality check flagged this week, not looked at yet.
          ...(w.to_check
            ? [{ label: `${plural(w.to_check, 'chat')} to check`, link: '/inbox?review=needs-look&status=all' }]
            : []),
          ...(w.to_review ? [{ label: `${w.to_review} waiting in Memory`, link: '/agents/sales?tab=learned' }] : []),
        ],
        where: names.length ? names.join(', ') : 'No channel yet',
        week: [
          plural(s.replies, 'reply', 'replies'),
          plural(s.orders, 'order'),
          s.handed ? `${s.handed} handed to you` : '',
        ]
          .filter(Boolean)
          .join(' · '),
        costUsd: await agentSpend(db, 'sales'),
      },
      ...(await customerAgents(rows.filter((r) => r.kind === 'customer' && !r.builtIn))),
      ...(await Promise.all(rows.filter((r) => r.kind === 'owner').map(forTeam))),
    ]
    return c.json(agents)

    /** The shop's own customer agents: replies and chats they answered, from the messages they wrote. */
    async function customerAgents(list: AgentRow[]): Promise<AgentSummary[]> {
      if (!list.length) return []
      const keys = list.map((r) => r.key)
      const [week, daily] = await Promise.all([
        // Per agent, the chats it replied in this week, and of those, the ones handed to the team or that ordered
        // after its first reply.
        db.execute<{ agent_key: string; replies: number; chats: number; handed: number; orders: number }>(sql`
          with mine as (
            select agent_key, conversation_id, min(created_at) as first_at, count(*)::int as replies
            from messages where sender_type = 'ai' and direction = 'outbound' and created_at > now() - interval '7 days'
              and agent_key in ${keys}
            group by agent_key, conversation_id
          )
          select agent_key, sum(replies)::int as replies, count(*)::int as chats,
            (count(*) filter (where exists (select 1 from ai_activity a where a.conversation_id = mine.conversation_id
              and a.kind = 'handed_over' and a.created_at >= mine.first_at)))::int as handed,
            coalesce(sum((select count(*) from orders o where o.conversation_id = mine.conversation_id
              and o.status <> 'cancelled' and o.created_at >= mine.first_at)), 0)::int as orders
          from mine group by agent_key`),
        db.execute<{ agent_key: string; day: string; replied: number }>(sql`
          select agent_key, ${localDay(sql`created_at`)} as day, count(*)::int as replied
          from messages where sender_type = 'ai' and direction = 'outbound' and created_at > now() - interval '15 days'
            and agent_key in ${keys} group by 1, 2`),
      ])
      return Promise.all(
        list.map(async (r) => {
          const w = by(week.rows, r.key)
          const live = r.status === 'live'
          return {
            ...own(r),
            working: false,
            days: days.map((date) => ({
              date,
              values: { replied: daily.rows.find((d) => d.agent_key === r.key && d.day === date)?.replied ?? 0 },
            })),
            on: live && settings.enabled,
            paused: false,
            shopLimitUsd,
            stats: [
              { label: 'Chats', value: (w?.chats ?? 0).toLocaleString('en') },
              { label: 'Orders', value: (w?.orders ?? 0).toLocaleString('en') },
              {
                label: 'Handled alone',
                value: w?.chats ? `${Math.round((100 * (w.chats - w.handed)) / w.chats)}%` : '–',
              },
              { label: 'Handed to you', value: (w?.handed ?? 0).toLocaleString('en') },
            ],
            needs: [],
            where: live
              ? names.join(', ') || 'No channel yet'
              : r.testers.length
                ? `Trying with ${plural(r.testers.length, 'customer')}`
                : '',
            week:
              live || r.testers.length
                ? [
                    plural(w?.chats ?? 0, 'chat'),
                    plural(w?.orders ?? 0, 'order'),
                    w?.handed ? `${w.handed} handed to you` : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')
                : 'Not taking chats yet',
            costUsd: await agentSpend(db, r.key),
          }
        }),
      )
    }
  })

  // The top strip of the Agents page: customer chats this week and how many the AI kept, the tests' latest runs, and
  // the month's spend against the limit.
  app.get('/overview', can('read', 'Workspace'), async (c) => {
    const [chats, tests, month] = await Promise.all([
      db.execute<{ chats: number; handed: number }>(sql`select
        count(distinct conversation_id) filter (where kind in ('replied', 'nudged'))::int as chats,
        count(distinct conversation_id) filter (where kind = 'handed_over')::int as handed
        from ai_activity where created_at > now() - interval '7 days'`),
      db.execute<{ passed: number; ran: number }>(sql`
        select count(*) filter (where passed)::int as passed, count(*)::int as ran
        from (select distinct on (test_id) passed from test_chat_runs order by test_id, created_at desc) latest`),
      aiMonthStatus(db),
    ])
    const week = chats.rows[0] ?? { chats: 0, handed: 0 }
    const overview: AgentsOverview = {
      chats: week.chats,
      handed: Math.min(week.handed, week.chats),
      tests: tests.rows[0] ?? { passed: 0, ran: 0 },
      spentUsd: month.spent,
      limitUsd: month.limit,
    }
    return c.json(overview)
  })

  // What the AI knows (Agents › Knowledge): what it reads, and what customers asked about in the last 30 days, each
  // topic with whether the AI handled it: it noted it didn't know (a gap) in one of its chats, or handed over a
  // third or more of them.
  app.get('/knows', can('read', 'Workspace'), async (c) => {
    const [counts, topics] = await Promise.all([
      db.execute<{
        products: number
        for_sale: number
        with_details: number
        pages: number
        skills: number
        skills_on: number
        fields: number
        private_fields: number
        remembered: number
      }>(sql`select
        (select count(*)::int from products) as products,
        (select count(*)::int from products where active) as for_sale,
        (select count(*)::int from products where active and details <> '{}'::jsonb) as with_details,
        (select count(*)::int from knowledge_sources) as pages,
        (select count(*)::int from playbooks) as skills,
        (select count(*)::int from playbooks where enabled and (ends_at is null or ends_at > now())) as skills_on,
        (select count(*)::int from customer_fields) as fields,
        (select count(*)::int from customer_fields where private) as private_fields,
        (select count(*)::int from contacts where attributes - 'sources' <> '{}'::jsonb) as remembered`),
      db.execute<{
        title: string
        chats: number
        quote: string | null
        ids: string[]
        gap: boolean
        handed: number
      }>(sql`
        with t as (
          select title, sum(chats)::int as chats,
            (array_agg(quotes->0->>'text' order by day desc) filter (where jsonb_array_length(quotes) > 0))[1] as quote
          from customer_themes where day > (now() - interval '30 days')::date group by title
        ), ids as (
          select title, array_agg(distinct cid) as ids
          from customer_themes, unnest(conversation_ids) as cid
          where day > (now() - interval '30 days')::date group by title
        )
        select t.title, t.chats, t.quote, (coalesce(ids.ids, '{}'))[1:5] as ids,
          exists (select 1 from learnings l where l.kind = 'gap' and l.conversation_ids && ids.ids) as gap,
          (select count(distinct a.conversation_id)::int from ai_activity a
            where a.kind = 'handed_over' and a.conversation_id = any(ids.ids)) as handed
        from t left join ids using (title) order by t.chats desc limit 8`),
    ])
    const n = counts.rows[0]
    if (!n) return c.json({ error: 'No counts' }, 500)
    const all = topics.rows.reduce((sum, t) => sum + t.chats, 0)
    return c.json({
      products: { total: n.products, forSale: n.for_sale, withDetails: n.with_details },
      pages: n.pages,
      skills: { total: n.skills, on: n.skills_on },
      fields: { total: n.fields, private: n.private_fields },
      remembered: n.remembered,
      topics: topics.rows.map((t) => ({
        title: t.title,
        chats: t.chats,
        share: all ? t.chats / all : 0,
        quote: t.quote,
        status: t.gap ? 'unknown' : t.handed * 3 >= Math.max(1, t.chats) ? 'handed' : 'covered',
        conversationIds: t.ids,
      })),
    } satisfies AgentsKnows)
  })

  // The setup agent: suggestions from three answers. Nothing is saved here.
  app.post('/setup/propose', can('update', 'Workspace'), zValidator('json', setupAnswersBody), async (c) =>
    c.json(await proposeSetup(c.req.valid('json'))),
  )

  // Adds what the owner kept from the suggestions: suggested lines become the Sales agent's steps after theirs, skills go to the Sales agent,
  // jobs are added from their templates (each once).
  app.post('/setup/apply', can('update', 'Workspace'), zValidator('json', applySetupBody), async (c) => {
    const body = c.req.valid('json')
    const addLines = (current: string, extra?: string) => {
      const have = new Set(current.split('\n').map((l) => l.trim().toLowerCase()))
      const fresh = (extra ?? '').split('\n').filter((l) => l.trim() && !have.has(l.trim().toLowerCase()))
      return [current.trim(), fresh.join('\n')].filter(Boolean).join('\n')
    }
    if (body.instructions) {
      // Each suggested line becomes one of the Sales agent's steps, after the owner's own.
      const { steps } = await getAgent(db, 'sales')
      const have = new Set(steps.map((l) => l.toLowerCase()))
      const fresh = body.instructions
        .split('\n')
        .map((l) =>
          l
            .replace(/^\s*(\d+[.)]|[-•*])\s*/, '')
            .trim()
            .slice(0, 500),
        )
        .filter((l) => l.length >= 2 && !have.has(l.toLowerCase()))
      await saveAgent(db, 'sales', { steps: [...steps, ...fresh].slice(0, MAX_AGENT_STEPS) })
    }
    const ai = await getAiSettings(db)
    const avoid = body.avoid ? addLines(ai.avoid, body.avoid).slice(0, 2000) : ai.avoid
    if (body.tone || avoid !== ai.avoid) {
      await db.update(aiSettings).set({ ...(body.tone ? { tone: body.tone } : {}), avoid })
      clearAiSettingsCache()
    }
    if (body.skills.length) {
      await db.insert(playbooks).values(body.skills.map((s) => ({ ...s, enabled: true, agents: ['sales'] })))
    }
    const added = new Set(
      (await db.select({ key: routines.templateKey }).from(routines)).map((r) => r.key).filter(Boolean),
    )
    for (const key of new Set(body.jobs)) {
      const template = findTemplate(key)
      if (!template || added.has(key)) continue
      await addRoutineFromTemplate(template, { createdByUserId: c.get('user').id })
    }
    await markTailored(db)
    return c.json({ ok: true })
  })

  // "Bring your rules": a pasted policy read into an agent draft, each part with the lines it came from. Nothing is
  // saved until the owner creates it.
  const reading = async (title: string, text: string): Promise<RulesReading> => {
    const lines = linesOfRules(text)
    if (lines.length < 2) throw new SourceError('Add a few more lines: say what should happen')
    return { title, lines, draft: await readRules(lines) }
  }
  const readFailed = (err: unknown) => {
    if (err instanceof SourceError) return { error: err.message, status: 422 as const }
    log.warn('[agents] rules not read:', err)
    return { error: 'Couldn’t read that. Try again, or paste fewer lines.', status: 502 as const }
  }

  app.post('/rules/read', can('update', 'Workspace'), zValidator('json', readRulesBody), async (c) => {
    const { title, text } = c.req.valid('json')
    try {
      return c.json(await reading(title, text))
    } catch (err) {
      const { error, status } = readFailed(err)
      return c.json({ error }, status)
    }
  })

  app.post(
    '/rules/read-file',
    can('update', 'Workspace'),
    bodyLimit({
      maxSize: MAX_KNOWLEDGE_FILE_BYTES + 64 * 1024,
      onError: (c) => c.json({ error: 'Files can be up to 10 MB' }, 413),
    }),
    async (c) => {
      const file = (await c.req.formData()).get('file')
      if (!(file instanceof File)) return c.json({ error: 'Choose a file' }, 400)
      const known =
        (KNOWLEDGE_FILE_TYPES as readonly string[]).includes(file.type) || /\.(pdf|txt|md)$/i.test(file.name)
      if (!known) return c.json({ error: 'Use a PDF or a text file, or paste the words' }, 415)
      try {
        const title = file.name.replace(/\.[^.]+$/, '').slice(0, 120) || 'Your rules'
        return c.json(await reading(title, await fileText(file)))
      } catch (err) {
        const { error, status } = readFailed(err)
        return c.json({ error }, status)
      }
    },
  )

  // The checked draft becomes an agent: a draft that takes no chats until its tests pass, with the document kept as
  // knowledge so its answers can quote it.
  app.post('/rules', can('update', 'Workspace'), zValidator('json', createFromRulesBody), async (c) => {
    const body = c.req.valid('json')
    const source = await saveKnowledge(db, {
      kind: 'text',
      title: body.title,
      content: body.lines.join('\n'),
      createdByUserId: c.get('user').id,
    })
    const customer = body.kind === 'customer'
    const row = await createAgent(db, {
      name: body.name,
      icon: body.icon,
      madeFromId: source.id,
      job: body.job,
      kind: body.kind,
      topics: [body.topics, body.notFor && `Not for: ${body.notFor}`].filter(Boolean).join('. ').slice(0, 500),
      // A team agent has no Never list that replies are checked against, so its never-lines join its steps.
      steps: [...body.steps.map((p) => p.text), ...(customer ? [] : body.never.map((p) => p.text))].slice(0, 20),
      handOver: body.handOver.map((p) => p.text),
      neverRules: customer ? [...new Set(body.never.map((p) => p.text))] : [],
      toolGroups: body.toolGroups,
    })
    if (customer && body.tests.length) await addAgentTests(row.key, body.tests)
    return c.json({ id: row.key }, 201)
  })

  // A new agent that works for the team.
  app.post('/', can('update', 'Workspace'), zValidator('json', createAgentBody), async (c) => {
    const row = await createAgent(db, c.req.valid('json'))
    return c.json({ id: row.key }, 201)
  })

  // A customer agent as a file to share: its words, tool groups, skills and tests; no code, nothing about the shop.
  app.get('/:id/file', can('read', 'Workspace'), async (c) => {
    const file = await agentDownload(c.req.param('id'))
    if (!file) return c.json({ error: 'Only agents you made that talk to customers can be downloaded' }, 404)
    return c.body(file.bytes as Uint8Array<ArrayBuffer>, 200, {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${file.fileName}"`,
    })
  })

  // An agent file read for the owner to check before adding it. No AI: the risky-line check is its own call.
  app.post(
    '/file/read',
    can('update', 'Workspace'),
    bodyLimit({
      maxSize: SKILL_FILE_MAX_BYTES + 64 * 1024,
      onError: (c) => c.json({ error: 'This file is too big. Agents are under 1 MB.' }, 413),
    }),
    async (c) => {
      const file = (await c.req.formData()).get('file')
      if (!(file instanceof File)) return c.json({ error: 'Choose a file' }, 400)
      try {
        const { agent, leftOut, notes } = await readAgentFile(new Uint8Array(await file.arrayBuffer()))
        const read: AgentFileRead = {
          fileName: file.name.slice(0, 200),
          agent,
          flags: notes,
          leftOut,
          name: await freeAgentName(agent.name),
        }
        return c.json(read)
      } catch (err) {
        if (err instanceof SkillFileError) return c.json({ error: err.message }, 400)
        throw err
      }
    },
  )

  // The lines of an agent from a file worth a look: links and contacts, and what the Decisions model sees as risky.
  app.post('/file/flags', can('update', 'Workspace'), zValidator('json', agentFile), async (c) =>
    c.json({ flags: await agentFlags(c.req.valid('json')) }),
  )

  // Copies a customer agent to another shop the person runs: a draft there with its skills and tests.
  app.post('/:id/copy', can('update', 'Workspace'), zValidator('json', copyToShopBody), async (c) => {
    const target = editableShop(c.get('shops'), c.req.valid('json').shopId, c.get('shop')?.id)
    if (!target) return c.json({ error: 'You can only copy to another shop you own or run' }, 403)
    const row = await copyAgentTo(c.req.param('id'), target.id, c.get('shop')?.name ?? 'another shop')
    if (!row) return c.json({ error: 'Only agents you made that talk to customers can be copied' }, 404)
    return c.json({ id: row.key, shop: target.name } satisfies CopiedToShop)
  })

  // Adds the agent the owner checked, as a draft that goes live only once its tests pass.
  app.post('/file', can('update', 'Workspace'), zValidator('json', importAgentBody), async (c) => {
    const { fileName, agent } = c.req.valid('json')
    const row = await importAgent(fileName, agent)
    return c.json({ id: row.key }, 201)
  })

  // "Check first": the agent's tests with new steps in place, against their last results. Nothing is saved.
  // Kept for a while, so starting a trial with the same words right after doesn't run (and pay for) them again.
  const checks = new Map<string, { at: number; run: Awaited<ReturnType<typeof checkAgentSteps>> }>()
  const checkWords = async (id: string, words: { steps: string[]; handOver: string[] }) => {
    const key = `${requireShopId()}:${id}:${JSON.stringify(words)}`
    const hit = checks.get(key)
    if (hit && Date.now() - hit.at < CHECK_KEEP_MS) return hit.run
    const run = await checkAgentSteps(id, words)
    checks.set(key, { at: Date.now(), run })
    return run
  }
  app.post(
    '/:id/check',
    can('update', 'Workspace'),
    zValidator('json', z.object({ steps: agentSteps, handOver: agentHandOver.default([]) })),
    async (c) => {
      const id = c.req.param('id')
      if (!(await getAgents(db)).some((a) => a.key === id)) return c.notFound()
      return c.json(await checkWords(id, c.req.valid('json')))
    },
  )

  // Trying changed words on some chats before they're used for all (agent_trials).
  const trialAction = async (c: Context<AuthEnv>, act: () => Promise<unknown>) => {
    try {
      await act()
      return c.json(await getAgentTrials(db, c.req.param('id') ?? ''))
    } catch (err) {
      if (err instanceof TrialError) return c.json({ error: err.message }, 400)
      throw err
    }
  }
  app.get('/:id/trials', can('read', 'Workspace'), async (c) => c.json(await getAgentTrials(db, c.req.param('id'))))
  // Starts only when its tests, with the new words in place, meet the go-live rule (95% and every safety case).
  app.post('/:id/trials', can('update', 'Workspace'), zValidator('json', startTrialBody), async (c) => {
    const id = c.req.param('id')
    const agent = (await getAgents(db)).find((a) => a.key === id)
    if (!agent) return c.notFound()
    const body = c.req.valid('json')
    const run = await checkWords(id, {
      steps: body.changes.steps ?? agent.steps,
      handOver: body.changes.handOver ?? agent.handOver,
    })
    if (!(await testsMeetGoLive(run)))
      return c.json({ error: `Only ${run.passed} of ${run.total} tests pass with these changes`, run }, 409)
    return trialAction(c, () => startAgentTrial(db, id, body, c.get('user').id))
  })
  app.post('/:id/trials/:trialId/share', can('update', 'Workspace'), zValidator('json', updateTrialBody), async (c) =>
    trialAction(c, () => raiseTrialShare(db, c.req.param('trialId'), c.req.valid('json').share)),
  )
  app.post('/:id/trials/:trialId/stop', can('update', 'Workspace'), async (c) =>
    trialAction(c, () => stopAgentTrial(db, c.req.param('trialId'))),
  )
  app.post('/:id/trials/:trialId/use', can('update', 'Workspace'), async (c) =>
    trialAction(c, () => useAgentTrial(db, c.req.param('trialId'), c.get('user').id)),
  )

  // Removes an agent the owner made; its jobs go back to the operations agent.
  app.delete('/:id', can('update', 'Workspace'), async (c) => {
    const id = c.req.param('id')
    const row = (await getAgents(db)).find((a) => a.key === id)
    if (!row) return c.notFound()
    if (row.builtIn) return c.json({ error: 'Built-in agents can’t be removed' }, 400)
    await deleteAgent(db, id)
    return c.body(null, 204)
  })

  // The owner's words, models and monthly cap for one agent (and the name and job of one they made).
  app.put('/:id', can('update', 'Workspace'), zValidator('json', updateAgentBody), async (c) => {
    const id = c.req.param('id') as AgentId
    const row = (await getAgents(db)).find((a) => a.key === id)
    if (!row) return c.notFound()
    const {
      monthlyLimitUsd,
      model,
      cheapModel,
      name,
      job,
      topics,
      neverRules,
      status,
      toolGroups,
      testers,
      handOver,
      ...rest
    } = c.req.valid('json')
    // Topics, going live and tool groups belong to the customer agents the owner made.
    const customer = row.kind === 'customer' && !row.builtIn
    // While a new version is being tried, its words stay as they are (the trial is compared against them).
    const changed = (a: string[] | undefined, b: string[]) => a !== undefined && a.join('\n') !== b.join('\n')
    if ((changed(rest.steps, row.steps) || changed(handOver, row.handOver)) && (await runningAgentTrial(db, id)))
      return c.json({ error: 'Finish trying the new version first' }, 409)
    // A draft goes live only once each of its tests passed on its latest run.
    if (customer && status === 'live' && row.status !== 'live' && !(await agentTestsPass(id)))
      return c.json({ error: 'Its tests must pass before it goes live' }, 409)
    await saveAgent(db, id, {
      // Built-in agents keep their names.
      ...(row.builtIn ? {} : { ...(name ? { name } : {}), ...(job !== undefined ? { job } : {}) }),
      ...(customer
        ? {
            ...(topics !== undefined ? { topics } : {}),
            ...(handOver ? { handOver } : {}),
            ...(neverRules ? { neverRules: [...new Set(neverRules)] } : {}),
            ...(status ? { status } : {}),
            ...(toolGroups ? { toolGroups: [...new Set(toolGroups)] } : {}),
            ...(testers ? { testers: [...new Set(testers)] } : {}),
          }
        : {}),
      ...rest,
      ...(model !== undefined ? { model: model || null } : {}),
      ...(cheapModel !== undefined ? { cheapModel: cheapModel || null } : {}),
      ...(monthlyLimitUsd !== undefined ? { monthlyLimit: monthlyLimitUsd } : {}),
    })
    return c.body(null, 204)
  })

  // Pause or resume the sales agent: the shop's master AI switch (no replies on any channel). The operations agent
  // acts when asked; routines pause on the Routines page.
  app.post('/:id/pause', can('update', 'Workspace'), zValidator('json', pauseAgentBody), async (c) => {
    const id = c.req.param('id')
    const { paused } = c.req.valid('json')
    await getAiSettings(db)
    if (id !== 'sales') return c.json({ error: 'This agent can’t be paused' }, 400)
    await db.update(aiSettings).set({ enabled: !paused })
    clearAiSettingsCache()
    return c.body(null, 204)
  })

  // An agent's memory (agents that work for the team): what it keeps across chats and runs, for its Memory tab.
  const teamAgent = async (id: string) => (await getAgents(db)).find((a) => a.key === id && a.kind === 'owner')
  app.get('/:id/memory', can('read', 'Workspace'), async (c) => {
    if (!(await teamAgent(c.req.param('id')))) return c.notFound()
    const id = c.req.param('id')
    const [text, tidied, pending] = await Promise.all([
      agentNote.read(id),
      agentNote.lastTidy(id).catch(() => null),
      agentNote.pending(id).catch(() => []),
    ])
    return c.json({ text, tidied, pending })
  })
  // A line it wrote after reading a customer's or an outside service's words: kept in memory, or dropped.
  app.post(
    '/:id/memory/pending/:lineId',
    can('update', 'Workspace'),
    zValidator('json', z.object({ keep: z.boolean() })),
    async (c) => {
      if (!(await teamAgent(c.req.param('id')))) return c.notFound()
      try {
        await agentNote.decide(c.req.param('id'), c.req.param('lineId'), c.req.valid('json').keep)
        return c.body(null, 204)
      } catch (err) {
        return c.json({ error: err instanceof Error ? err.message : 'Could not save' }, 409)
      }
    },
  )
  // Puts the note back as it was before the AI last tidied it.
  app.post('/:id/memory/undo-tidy', can('update', 'Workspace'), async (c) => {
    if (!(await teamAgent(c.req.param('id')))) return c.notFound()
    try {
      await agentNote.undoTidy(c.req.param('id'))
      return c.body(null, 204)
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Could not undo' }, 409)
    }
  })
  app.put('/:id/memory', can('update', 'Workspace'), zValidator('json', agentMemoryBody), async (c) => {
    if (!(await teamAgent(c.req.param('id')))) return c.notFound()
    try {
      await agentNote.write(c.req.param('id'), c.req.valid('json').text)
      return c.body(null, 204)
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Could not save' }, 400)
    }
  })

  // The built-in instructions it reads, shown read-only on its Instructions tab.
  app.get('/:id/prompt', can('read', 'Workspace'), async (c) => {
    const id = c.req.param('id') as AgentId
    if (!(await getAgents(db)).some((a) => a.key === id)) return c.notFound()
    try {
      return c.json({ text: await agentPrompt(id) })
    } catch {
      // No model or key yet still shows the page.
      return c.json({ text: '' })
    }
  })

  // What one agent did lately, newest first.
  app.get('/:id/activity', can('read', 'Workspace'), zValidator('query', agentActivityParams), async (c) => {
    const id = c.req.param('id') as AgentId
    if (!(await getAgents(db)).some((a) => a.key === id)) return c.notFound()
    const { before, limit } = c.req.valid('query')
    return c.json(await recent(id, c.get('user').id, limit, before))
  })

  return app
}
