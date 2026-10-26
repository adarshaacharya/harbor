import { Agent } from '@mastra/core/agent'
import { RequestContext } from '@mastra/core/request-context'
import { createTool } from '@mastra/core/tools'
import {
  and,
  autoAssign,
  conversations,
  eq,
  getAiSettingsCached,
  getDb,
  getWorkspace,
  goals,
  isShopMember,
  lt,
  notifyUsers,
  opsRounds,
  orders,
  shopDate,
  sql,
  startGoal,
  users,
} from '@omni/db'
import type { OpsRound } from '@omni/shared'
import { z } from 'zod'
import { resolveModel } from './sales-agent.ts'

type Action = OpsRound['actions'][number]
type Ctx = { requestContext?: { get(key: string): unknown } }
const record = (c: Ctx, action: Action) => (c.requestContext?.get('actions') as Action[] | undefined)?.push(action)
const rows = async <T>(query: ReturnType<typeof sql>) =>
  (await getDb().execute<T & Record<string, unknown>>(query)).rows as T[]

/** At most this many new goals per round, so a bad morning cannot flood customers. */
const MAX_GOALS_PER_ROUND = 5

const waitingChats = createTool({
  id: 'waiting-chats',
  description: 'Open chats where the customer wrote last and nobody has answered for over an hour, oldest first.',
  inputSchema: z.object({}),
  execute: async () =>
    rows<{
      id: string
      customer: string
      waiting_hours: number
      assignee: string | null
      assignee_id: string | null
      ai_on: boolean
      last: string
    }>(sql`
      select c.id, coalesce(ct.name, ct.phone, 'Visitor') as customer, c.ai_enabled as ai_on, u.name as assignee, u.id as assignee_id,
        round(extract(epoch from now() - m.created_at) / 3600)::int as waiting_hours, left(m.content, 120) as last
      from conversations c join contacts ct on ct.id = c.contact_id left join users u on u.id = c.assignee_user_id
      join lateral (select * from messages m where m.conversation_id = c.id and m.sender_type <> 'system' and not m.is_private
        order by m.created_at desc limit 1) m on true
      where c.status <> 'resolved' and m.direction = 'inbound' and m.created_at < now() - interval '1 hour'
      order by m.created_at limit 15`),
})

const ordersAwaiting = createTool({
  id: 'orders-awaiting-approval',
  description: 'Orders waiting for a teammate to confirm for over two hours.',
  inputSchema: z.object({}),
  execute: async () =>
    rows<{ number: number; customer: string | null; total: number; currency: string; hours: number }>(sql`
      select number, customer_name as customer, total::float, currency,
        round(extract(epoch from now() - created_at) / 3600)::int as hours
      from orders where status = 'pending' and created_at < now() - interval '2 hours' order by created_at limit 15`),
})

const stockRunningOut = createTool({
  id: 'stock-running-out',
  description: 'Items with 2 or fewer left that sold in the last 14 days: candidates to reorder.',
  inputSchema: z.object({}),
  execute: async () =>
    rows<{ item: string; stock: number; sold_14d: number }>(sql`
      select p.name || case when v.label = 'Default' then '' else ' (' || v.label || ')' end as item, v.stock,
        coalesce(sum(oi.quantity) filter (where o.created_at > now() - interval '14 days' and o.status <> 'cancelled'), 0)::int as sold_14d
      from product_variants v join products p on p.id = v.product_id
      left join order_items oi on oi.variant_id = v.id left join orders o on o.id = oi.order_id
      where p.active and v.stock <= 2 group by p.name, v.label, v.stock
      having coalesce(sum(oi.quantity) filter (where o.created_at > now() - interval '14 days' and o.status <> 'cancelled'), 0) > 0
      order by v.stock limit 10`),
})

const goalsOverview = createTool({
  id: 'goals-overview',
  description: 'What autopilot is working on, and goals that ended needing a teammate in the last day.',
  inputSchema: z.object({}),
  execute: async () => ({
    active: await rows<{ objective: string; kind: string }>(
      sql`select objective, kind from goals where status = 'active' order by created_at desc limit 20`,
    ),
    stuck: await rows<{ objective: string; outcome: string | null }>(sql`
      select objective, outcome from goals where status = 'failed' and completed_at > now() - interval '1 day' limit 10`),
  }),
})

const team = createTool({
  id: 'team',
  description: 'Teammates in this shop with their role, availability and open chats.',
  inputSchema: z.object({}),
  execute: async () =>
    rows<{ id: string; name: string; status: string; open_chats: number }>(sql`
      select u.id, u.name, coalesce(s.status, 'online') as status,
        (select count(*)::int from conversations c where c.assignee_user_id = u.id and c.status <> 'resolved') as open_chats
      from users u left join agent_status s on s.user_id = u.id
      where (u.banned is null or not u.banned) and exists (select 1 from members m
        where m.user_id = u.id and m.organization_id = current_setting('app.shop_id', true))`),
})

const remindTeammate = createTool({
  id: 'remind-teammate',
  description:
    'Send a teammate a bell item (and Telegram, when linked) about a chat that needs them, e.g. waiting long or a ' +
    'handover nobody picked up. One per chat.',
  inputSchema: z.object({
    conversationId: z.string().uuid().optional().describe('The chat it is about'),
    orderNumber: z.number().int().optional().describe('Or the order it is about'),
    teammateId: z.string().describe('The id from team, or assignee_id from waiting-chats (not a name)'),
    note: z.string().min(5).max(200).describe('Why, e.g. "Waiting 5 hours for an answer about a bulk order"'),
  }),
  execute: async ({ conversationId, orderNumber, teammateId, note }, context) => {
    const db = getDb()
    const [order] = orderNumber
      ? await db
          .select({ id: orders.id, conversationId: orders.conversationId })
          .from(orders)
          .where(eq(orders.number, orderNumber))
      : []
    if (!conversationId && !order) return { ok: false, error: 'Say which chat or order it is about' }
    const [person] = await db
      .select({ name: users.name })
      .from(users)
      .where(and(eq(users.id, teammateId), isShopMember()))
    if (!person) return { ok: false, error: 'Not on this team' }
    await notifyUsers(db, [teammateId], {
      kind: 'goal',
      conversationId: conversationId ?? order?.conversationId ?? null,
      orderId: order?.id ?? null,
      actorType: 'ai',
      body: note,
    })
    record(context, { kind: 'reminded', detail: `${person.name}: ${note}` })
    return { ok: true }
  },
})

const assignWaiting = createTool({
  id: 'assign-waiting-chat',
  description: 'Give an unassigned waiting chat to the online teammate next in line (round robin).',
  inputSchema: z.object({ conversationId: z.string().uuid() }),
  execute: async ({ conversationId }, context) => {
    const db = getDb()
    const [chat] = await db
      .select({ assignee: conversations.assigneeUserId })
      .from(conversations)
      .where(eq(conversations.id, conversationId))
    if (!chat) return { ok: false, error: 'No such chat' }
    if (chat.assignee) return { ok: false, error: 'Already assigned; remind the assignee instead' }
    const who = await autoAssign(db, conversationId)
    if (!who) return { ok: false, error: 'Nobody is online with room for another chat' }
    record(context, { kind: 'assigned', detail: `A waiting chat to ${who.name}` })
    return { ok: true, assignedTo: who.name }
  },
})

const startFollowUp = createTool({
  id: 'start-follow-up-goal',
  description:
    'Have the AI follow up with a customer on its own (it keeps to the autopilot limits). Only for chats where a ' +
    'customer clearly needs something done and no goal is running.',
  inputSchema: z.object({
    conversationId: z.string().uuid(),
    objective: z.string().min(10).max(300),
  }),
  execute: async ({ conversationId, objective }, context) => {
    const db = getDb()
    const started = ((context.requestContext?.get('actions') as Action[] | undefined) ?? []).filter(
      (a) => a.kind === 'goal',
    ).length
    if (started >= MAX_GOALS_PER_ROUND) return { ok: false, error: 'Enough new goals for today' }
    const [chat] = await db
      .select({ contactId: conversations.contactId, aiOn: conversations.aiEnabled })
      .from(conversations)
      .where(eq(conversations.id, conversationId))
    if (!chat) return { ok: false, error: 'No such chat' }
    if (!chat.aiOn) return { ok: false, error: 'A teammate has taken over this chat; remind them instead' }
    const [running] = await db
      .select({ id: goals.id })
      .from(goals)
      .where(and(eq(goals.conversationId, conversationId), eq(goals.status, 'active')))
    if (running) return { ok: false, error: 'A goal is already running in this chat' }
    await startGoal(db, {
      kind: 'custom',
      objective,
      conversationId,
      contactId: chat.contactId,
      nextCheckAt: new Date(),
      maxAttempts: 2,
      gapHours: 20,
      deadlineAt: new Date(Date.now() + 3 * 86_400_000),
      createdBy: 'ai',
    })
    record(context, { kind: 'goal', detail: objective })
    return { ok: true }
  },
})

/** The ops agent: looks over the whole shop once a day and keeps things moving, within the autopilot rules. */
export const opsAgent = new Agent({
  id: 'ops-agent',
  name: 'Ops agent',
  instructions: async () => {
    const db = getDb()
    const shop = await getWorkspace(db)
    const now = new Intl.DateTimeFormat('en-GB', {
      dateStyle: 'full',
      timeStyle: 'short',
      timeZone: shop.timezone,
    }).format(new Date())
    return [
      `You run the morning round for ${shop.name}. It is ${now}. Customers are served by the sales AI and the team; your job is to keep things from falling through the cracks.`,
      'Check: waiting-chats, orders-awaiting-approval, stock-running-out, goals-overview, team.',
      'Then act, sparingly:',
      '- A chat waiting over 2 hours: if unassigned, assign-waiting-chat; if assigned (or the AI handed it over), remind-teammate the assignee once.',
      '- Orders awaiting approval over 2 hours: one remind-teammate to an owner or admin, with the oldest orderNumber and all the numbers in the note.',
      '- A customer clearly left needing something the AI can do (an answer, a quote it can give): start-follow-up-goal. Never for chats a teammate took over.',
      'Do nothing else. Never message customers directly.',
      'Finish with a short report for the owner, in plain English, at most 8 lines: what you found, what you did, and what needs them (e.g. reorder suggestions, stuck goals). Use bullet points starting with "• ". If all is calm, say so in one line.',
    ].join('\n')
  },
  model: async () => resolveModel(await getAiSettingsCached(getDb())),
  tools: {
    waitingChats,
    ordersAwaiting,
    stockRunningOut,
    goalsOverview,
    team,
    remindTeammate,
    assignWaiting,
    startFollowUp,
  },
})

/** Runs the ops agent in the current shop and returns the report, the actions taken and the trace. */
async function runOpsRound() {
  const actions: Action[] = []
  const requestContext = new RequestContext<{ actions: Action[] }>()
  requestContext.set('actions', actions)
  const { getMastra } = await import('../index.ts')
  const result = await getMastra()
    .getAgentById('ops-agent')
    .generate('Do the morning round now.', { requestContext, maxSteps: 16 })
  const report =
    result.steps
      .map((s) => s.text?.trim())
      .filter(Boolean)
      .at(-1) ?? result.text.trim()
  return { report, actions, traceId: result.traceId }
}

/**
 * Today's round in the current shop: claimed by inserting today's row (once a day, even with several workers),
 * then the report and actions are saved on it. `again` replaces a round that already ran today ("Run now").
 */
export async function runTodaysRound(options: { again?: boolean } = {}) {
  const db = getDb()
  const today = shopDate((await getWorkspace(db)).timezone)
  if (options.again) await db.delete(opsRounds).where(eq(opsRounds.ranOn, today))
  // A round cut off by a restart would block the day; after ten minutes it is given up.
  else
    await db
      .delete(opsRounds)
      .where(
        and(
          eq(opsRounds.ranOn, today),
          eq(opsRounds.status, 'running'),
          lt(opsRounds.createdAt, new Date(Date.now() - 600_000)),
        ),
      )
  const [claimed] = await db.insert(opsRounds).values({ ranOn: today }).onConflictDoNothing().returning()
  if (!claimed) return undefined
  try {
    const result = await runOpsRound()
    const [done] = await db
      .update(opsRounds)
      .set({ status: 'done', report: result.report, actions: result.actions, aiTraceId: result.traceId ?? null })
      .where(eq(opsRounds.id, claimed.id))
      .returning()
    return done
  } catch (err) {
    await db
      .update(opsRounds)
      .set({ status: 'failed', report: err instanceof Error ? err.message.slice(0, 300) : 'The round failed' })
      .where(eq(opsRounds.id, claimed.id))
    throw err
  }
}
