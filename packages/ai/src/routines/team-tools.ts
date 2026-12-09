import {
  and,
  autoAssign,
  conversations,
  eq,
  getDb,
  goals,
  isShopMember,
  notifyUsers,
  orders,
  segmentFilter,
  sql,
  users,
  vectorLiteral,
} from '@harbor/db'
import type { RoutineRunItem } from '@harbor/shared'
import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { embedQuery } from '../embeddings.ts'
import { beginFollowUp } from '../follow-ups/run.ts'

type Action = RoutineRunItem['actions'][number]
type Ctx = { requestContext?: { get(key: string): unknown } }
const record = (c: Ctx, action: Action) => (c.requestContext?.get('actions') as Action[] | undefined)?.push(action)
const rows = async <T>(query: ReturnType<typeof sql>) =>
  (await getDb().execute<T & Record<string, unknown>>(query)).rows as T[]

/** How close in meaning a message must be to count as asking about a product: stricter than search, which ranks. */
const ASKED_SIMILARITY = 0.5

/** At most this many new goals per run, so one bad run cannot flood customers. */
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
      where p.active and p.duration_minutes is null and v.stock <= 2 group by p.name, v.label, v.stock
      having coalesce(sum(oi.quantity) filter (where o.created_at > now() - interval '14 days' and o.status <> 'cancelled'), 0) > 0
      order by v.stock limit 10`),
})

const goalsOverview = createTool({
  id: 'goals-overview',
  description: 'What routines are working on, and goals that ended needing a teammate in the last day.',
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
    'Have the AI follow up with a customer on its own (it keeps to the follow-up limits). Only for chats where a ' +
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
    if (started >= MAX_GOALS_PER_ROUND) return { ok: false, error: 'Enough new goals for this run' }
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
    await beginFollowUp({
      kind: 'custom',
      objective,
      conversationId,
      contactId: chat.contactId,
      // The routine that started it, so its WhatsApp template is used past the 24-hour window.
      routineId: (context.requestContext?.get('routineId') as string | undefined) ?? null,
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

/**
 * Who wanted a product, for a routine that tells them it's back: chats where the AI sent its card, where the
 * customer named it (fuzzy word match), or wrote about something close in meaning. Skips anyone already waiting
 * on an alert for it, with a goal running, or who has ordered it since. The agent reads each chat and decides.
 */
const findAskers = createTool({
  id: 'find-askers',
  description:
    'Customers who asked about a product in the last days (it sent its card, they named it, or wrote about ' +
    'something close), with what they said. For a back-in-stock routine: read each chat before following up, and ' +
    'skip anyone who didn’t clearly want it or bought something else.',
  inputSchema: z.object({
    variantId: z.string().uuid().describe('The product option the event is about (the event subject)'),
    days: z.number().int().min(1).max(60).default(14),
  }),
  execute: async ({ variantId, days }) => {
    const db = getDb()
    const [product] = await rows<{ id: string; name: string; category: string | null; label: string }>(sql`
      select p.id, p.name, p.category, v.label from product_variants v join products p on p.id = v.product_id
      where v.id = ${variantId}`)
    if (!product) return { error: 'No such product option' }
    const since = sql`now() - make_interval(days => ${days})`
    const near = await embedQuery(db, [product.name, product.category].filter(Boolean).join(' · '))
    const meaning = near
      ? sql`or (m.direction = 'inbound' and m.embedding_model = ${near.model}
          and 1 - (m.embedding <=> ${vectorLiteral(near.values)}::vector) > ${ASKED_SIMILARITY})`
      : sql``
    const found = await rows<{
      conversation_id: string
      customer: string
      said: string
      at: string
      card: boolean
    }>(sql`
      select distinct on (c.id) c.id as conversation_id, coalesce(ct.name, ct.phone, 'A customer') as customer,
        left(m.content, 200) as said, m.created_at as at,
        (m.direction = 'outbound') as card
      from messages m
      join conversations c on c.id = m.conversation_id
      join contacts ct on ct.id = c.contact_id
      where m.created_at > ${since} and not m.is_private and ct.opted_out_at is null
        and (
          (m.direction = 'outbound' and m.attachments @> ${JSON.stringify([{ card: { productId: product.id } }])}::jsonb)
          or (m.direction = 'inbound' and word_similarity(${product.name}, m.content) > 0.6)
          ${meaning}
        )
        and not exists (select 1 from goals g where g.conversation_id = c.id and g.status = 'active')
        and not exists (select 1 from orders o join order_items i on i.order_id = o.id
          join product_variants pv on pv.id = i.variant_id
          where o.contact_id = ct.id and pv.product_id = ${product.id} and o.created_at > m.created_at
            and o.status <> 'cancelled')
      order by c.id, m.created_at desc
      limit 40`)
    const name = product.label === 'Default' ? product.name : `${product.name} (${product.label})`
    return {
      product: name,
      askers: found.slice(0, 20).map((r) => ({
        conversationId: r.conversation_id,
        customer: r.customer,
        how: r.card ? 'you sent its card' : 'they wrote',
        said: r.said,
        when: r.at,
      })),
      note: 'Read each chat (the customer’s words) before starting a follow-up; skip unclear ones. Never more than one message each.',
    }
  },
})

/** The customer groups a routine may reach out to, from their buying rhythm (customer insights). */
const OUTREACH_GROUPS = ['due_soon', 'at_risk', 'lapsed', 'vip', 'one_time'] as const

/**
 * Customers in one of the shop's groups, for a routine the owner set up to reach them (a reorder reminder, a
 * win-back): their latest chat, what they usually buy and when they last ordered. Leaves out anyone who opted out,
 * has a goal running, or whose chat a teammate has taken; the shop's weekly cap still applies when following up.
 */
const findCustomers = createTool({
  id: 'find-customers',
  description:
    'Customers in one of the shop’s groups (due to order soon, at risk, lapsed, VIP, bought once), each with their ' +
    'latest chat, what they usually buy and when they last ordered. For a routine the owner set up to reach a group: ' +
    'follow up with each one at most once.',
  inputSchema: z.object({
    group: z.enum(OUTREACH_GROUPS).describe('due_soon: their usual order is due this week; lapsed: long gone quiet'),
    limit: z.number().int().min(1).max(30).default(15),
  }),
  execute: async ({ group, limit }) => {
    const filter = segmentFilter(group) ?? sql`true`
    const found = await rows<{
      conversation_id: string
      customer: string
      usually: { name: string; count: number }[]
      last_order_at: string | null
    }>(sql`
      select distinct on ("contacts"."id") c.id as conversation_id,
        coalesce("contacts"."name", "contacts"."phone", 'A customer') as customer,
        coalesce(ci.top_products, '[]'::jsonb) as usually, ci.last_order_at
      from contacts "contacts"
      join conversations c on c.contact_id = "contacts"."id"
      left join customer_insights ci on ci.contact_id = "contacts"."id"
      where ${filter} and "contacts"."opted_out_at" is null and c.ai_enabled
        and not exists (select 1 from goals g where g.contact_id = "contacts"."id" and g.status = 'active')
      order by "contacts"."id", c.last_message_at desc nulls last
      limit ${limit}`)
    return {
      customers: found.map((r) => ({
        conversationId: r.conversation_id,
        customer: r.customer,
        usually: r.usually.slice(0, 3).map((p) => p.name),
        lastOrdered: r.last_order_at,
      })),
      note: 'One friendly message each at most, about what they usually buy; skip anyone whose chat shows they wouldn’t want it.',
    }
  },
})

/** Tools to keep the team moving: what is waiting, and assigning or reminding teammates. */
export const teamTools = {
  waitingChats,
  ordersAwaiting,
  stockRunningOut,
  goalsOverview,
  team,
  remindTeammate,
  assignWaiting,
}

/** Starting a follow-up goal with a customer. */
export const outreachTools = { startFollowUp, findAskers, findCustomers }
