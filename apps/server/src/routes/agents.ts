import { zValidator } from '@hono/zod-validator'
import {
  type AgentRow,
  agentSpend,
  aiSettings,
  clearAiSettingsCache,
  createAgent,
  type Db,
  deleteAgent,
  getAgents,
  getAiSettings,
  saveAgent,
  sql,
} from '@omni/db'
import {
  type AgentActivityItem,
  type AgentId,
  type AgentSummary,
  type AiActivityKind,
  CHANNELS,
  createAgentBody,
  isBuiltInAgent,
  pauseAgentBody,
  updateAgentBody,
} from '@omni/shared'
import { Hono } from 'hono'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

const CHANNEL_NAMES: Record<(typeof CHANNELS)[number], string> = {
  whatsapp: 'WhatsApp',
  instagram: 'Instagram',
  messenger: 'Messenger',
  email: 'Email',
  widget: 'Website chat',
}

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
}

const n = (rows: unknown[], key = 'n') => Number((rows[0] as Record<string, unknown> | undefined)?.[key] ?? 0)
const plural = (count: number, one: string, many = `${one}s`) =>
  `${count.toLocaleString('en')} ${count === 1 ? one : many}`

/**
 * The Agents page: each agent's status, where it works, its last 7 days and its cost this month, added up from
 * what is already recorded (AI activity, assistant chats, Autopilot runs, AI usage). Owners and admins.
 */
export function agentRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()

  app.get('/', can('read', 'Workspace'), async (c) => {
    const week = sql`created_at > now() - interval '7 days'`
    const [channels, sales, waiting, assistant, jobs, runs, chats] = await Promise.all([
      db.execute(sql`select distinct channel from inboxes where ai_enabled`),
      db.execute(sql`select
        count(*) filter (where kind in ('replied', 'nudged'))::int as replies,
        count(*) filter (where kind = 'order_placed')::int as orders,
        count(*) filter (where kind = 'handed_over')::int as handed,
        count(distinct conversation_id) filter (where kind in ('replied', 'nudged'))::int as chats,
        count(distinct conversation_id) filter (where kind = 'handed_over')::int as handed_chats
        from ai_activity where ${week}`),
      db.execute(sql`select
        (select count(*)::int from conversations where status = 'pending') as waiting,
        (select count(*)::int from learnings where status = 'proposed') as to_review,
        (select count(*)::int from approvals where status = 'pending') as approvals,
        (select count(*)::int from chat_reviews where flagged and verdict is null and signals <> '{}'::jsonb
          and created_at > now() - interval '7 days') as to_check`),
      db.execute(sql`select count(*)::int as n from assistant_turns where role = 'user' and ${week}`),
      db.execute<{ agent_key: string; on_count: number }>(
        sql`select agent_key, count(*) filter (where enabled)::int as on_count from routines group by agent_key`,
      ),
      db.execute<{ agent_key: string; n: number; failed: number }>(sql`select ro.agent_key, count(*)::int as n,
        count(*) filter (where r.status = 'failed')::int as failed
        from routine_runs r join routines ro on ro.id = r.routine_id
        where r.started_at > now() - interval '7 days' group by ro.agent_key`),
      db.execute<{ agent_key: string; n: number }>(sql`select agent_key, count(*)::int as n from assistant_chats
        where updated_at > now() - interval '7 days' group by agent_key`),
    ])
    // Channel types, not account names: "WhatsApp, Website chat".
    const names = CHANNELS.filter((ch) => channels.rows.some((r) => (r as { channel: string }).channel === ch)).map(
      (ch) => CHANNEL_NAMES[ch],
    )
    const s = sales.rows[0] as { replies: number; orders: number; handed: number; chats: number; handed_chats: number }
    const w = waiting.rows[0] as { waiting: number; to_review: number; approvals: number; to_check: number }
    const alone = s.chats ? Math.round((100 * Math.max(0, s.chats - s.handed_chats)) / s.chats) : null
    const by = <T extends { agent_key: string }>(list: T[], key: string) => list.find((r) => r.agent_key === key)
    const settings = await getAiSettings(db)
    const shopLimitUsd = settings.monthlyLimit
    const rows = await getAgents(db)
    const own = (r: AgentRow) => {
      return {
        id: r.key,
        name: r.name,
        job: r.job,
        kind: r.kind,
        instructions: r.instructions,
        model: r.model,
        cheapModel: r.cheapModel,
        monthlyLimitUsd: r.monthlyLimit,
      }
    }
    const salesRow = rows.find((a) => a.key === 'sales')
    if (!salesRow) throw new Error('sales agent missing')
    // Agents that work for the team (the shop assistant and any the owner made): chats with them and their jobs.
    const forTeam = async (r: AgentRow): Promise<AgentSummary> => {
      const builtIn = r.key === 'assistant'
      const asked = builtIn ? n(assistant.rows) : (by(chats.rows, r.key)?.n ?? 0)
      const ran = by(runs.rows, r.key)
      const jobsOn = by(jobs.rows, r.key)?.on_count ?? 0
      const failed = ran?.failed ?? 0
      return {
        ...own(r),
        on: true,
        paused: false,
        shopLimitUsd,
        stats: [
          { label: builtIn ? 'Questions' : 'Chats', value: asked.toLocaleString('en') },
          { label: 'Job runs', value: (ran?.n ?? 0).toLocaleString('en') },
          { label: 'Failed runs', value: failed.toLocaleString('en') },
        ],
        needs: failed ? [{ label: `${plural(failed, 'job')} failed`, link: '/autopilot' }] : [],
        where: [builtIn ? 'Ask, Telegram' : 'Ask', jobsOn ? plural(jobsOn, 'job') : ''].filter(Boolean).join(' · '),
        week: [
          plural(asked, builtIn ? 'question' : 'chat'),
          ran?.n ? plural(ran.n, 'job run') : '',
          failed ? `${failed} failed` : '',
        ]
          .filter(Boolean)
          .join(' · '),
        costUsd: await agentSpend(db, r.key),
      }
    }
    const agents: AgentSummary[] = [
      {
        ...own(salesRow),
        on: settings.enabled && names.length > 0,
        paused: !settings.enabled,
        shopLimitUsd,
        stats: [
          { label: 'Replies', value: s.replies.toLocaleString('en') },
          { label: 'Orders', value: s.orders.toLocaleString('en') },
          { label: 'Handled alone', value: alone === null ? '–' : `${alone}%` },
          { label: 'Handed to you', value: s.handed.toLocaleString('en') },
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
      ...(await Promise.all(rows.filter((r) => r.kind === 'owner').map(forTeam))),
    ]
    return c.json(agents)
  })

  // A new agent that works for the team.
  app.post('/', can('update', 'Workspace'), zValidator('json', createAgentBody), async (c) => {
    const row = await createAgent(db, c.req.valid('json'))
    return c.json({ id: row.key }, 201)
  })

  // Removes an agent the owner made; its jobs go back to the shop assistant.
  app.delete('/:id', can('update', 'Workspace'), async (c) => {
    const id = c.req.param('id')
    if (isBuiltInAgent(id)) return c.json({ error: 'Built-in agents can’t be removed' }, 400)
    if (!(await getAgents(db)).some((a) => a.key === id)) return c.notFound()
    await deleteAgent(db, id)
    return c.body(null, 204)
  })

  // The owner's words, models and monthly cap for one agent (and the name and job of one they made).
  app.put('/:id', can('update', 'Workspace'), zValidator('json', updateAgentBody), async (c) => {
    const id = c.req.param('id') as AgentId
    if (!(await getAgents(db)).some((a) => a.key === id)) return c.notFound()
    const { monthlyLimitUsd, model, cheapModel, name, job, ...rest } = c.req.valid('json')
    await saveAgent(db, id, {
      // Built-in agents keep their names.
      ...(isBuiltInAgent(id) ? {} : { ...(name ? { name } : {}), ...(job !== undefined ? { job } : {}) }),
      ...rest,
      ...(model !== undefined ? { model: model || null } : {}),
      ...(cheapModel !== undefined ? { cheapModel: cheapModel || null } : {}),
      ...(monthlyLimitUsd !== undefined ? { monthlyLimit: monthlyLimitUsd } : {}),
    })
    return c.body(null, 204)
  })

  // Pause or resume the sales agent: the shop's master AI switch (no replies on any channel). The shop assistant
  // acts when asked; Autopilot's jobs pause on the Autopilot page.
  app.post('/:id/pause', can('update', 'Workspace'), zValidator('json', pauseAgentBody), async (c) => {
    const id = c.req.param('id')
    const { paused } = c.req.valid('json')
    await getAiSettings(db)
    if (id !== 'sales') return c.json({ error: 'This agent can’t be paused' }, 400)
    await db.update(aiSettings).set({ enabled: !paused })
    clearAiSettingsCache()
    return c.body(null, 204)
  })

  // What one agent did lately, newest first.
  app.get('/:id/activity', can('read', 'Workspace'), async (c) => {
    const id = c.req.param('id') as AgentId
    if (!(await getAgents(db)).some((a) => a.key === id)) return c.notFound()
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
        order by a.created_at desc limit 30`)
      items = rows.map((r) => ({
        id: r.id,
        at: new Date(r.at).toISOString(),
        text: `${r.name ? `${r.name} · ` : ''}${DID[r.kind]}: ${r.summary.replace(/\s+/g, ' ')}`,
        link: r.conversation_id ? `/inbox/${r.conversation_id}` : null,
      }))
    } else {
      // The viewer's own chats with it (teammates' questions are theirs) and the Autopilot jobs it ran.
      const [chats, runs] = await Promise.all([
        db.execute<{ id: string; at: Date; title: string }>(sql`
          select id, updated_at as at, title from assistant_chats
          where user_id = ${c.get('user').id} and agent_key = ${id}
          order by updated_at desc limit 30`),
        db.execute<{ id: string; at: Date; name: string; status: string; error: string | null }>(sql`
          select r.id, r.started_at as at, ro.name, r.status, r.error
          from routine_runs r join routines ro on ro.id = r.routine_id
          where ro.agent_key = ${id} order by r.started_at desc limit 30`),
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
          text: `Autopilot · ${r.name}: ${r.status === 'failed' ? `failed${r.error ? ` (${r.error.slice(0, 80)})` : ''}` : r.status === 'running' ? 'running' : 'done'}`,
          link: '/autopilot',
        })),
      ]
        .sort((a, b) => b.at.localeCompare(a.at))
        .slice(0, 30)
    }
    return c.json(items)
  })

  return app
}
