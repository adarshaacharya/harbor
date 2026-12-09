import { beginFollowUp, endFollowUp, explainTrace } from '@harbor/ai'
import {
  and,
  contacts,
  conversations,
  type Db,
  desc,
  eq,
  goalEvents,
  goals,
  inArray,
  isNull,
  orders,
  routines,
  sql,
} from '@harbor/db'
import { createGoalBody, type GoalEventItem, type GoalItem, type GoalStatus } from '@harbor/shared'
import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { z } from 'zod'
import type { AuthEnv } from '../auth.ts'
import { forbidden } from '../authorize.ts'

const goalColumns = {
  goal: goals,
  contactName: contacts.name,
  orderNumber: orders.number,
  routineName: routines.name,
}

type Row = {
  goal: typeof goals.$inferSelect
  contactName: string | null
  orderNumber: number | null
  routineName: string | null
}

const toItem = ({ goal: g, contactName, orderNumber, routineName }: Row): GoalItem => ({
  id: g.id,
  kind: g.kind,
  routineName,
  objective: g.objective,
  status: g.status,
  conversationId: g.conversationId,
  contactName,
  orderNumber,
  nextCheckAt: g.nextCheckAt?.toISOString() ?? null,
  attempts: g.attempts,
  maxAttempts: g.maxAttempts,
  deadlineAt: g.deadlineAt?.toISOString() ?? null,
  outcome: g.outcome,
  createdBy: g.createdBy === 'contact' ? 'system' : g.createdBy,
  createdAt: g.createdAt.toISOString(),
  completedAt: g.completedAt?.toISOString() ?? null,
})

/** Follow-ups (goals) the AI works on with customers across hours and days. */
export function goalRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()

  const select = () =>
    db
      .select(goalColumns)
      .from(goals)
      .leftJoin(contacts, eq(contacts.id, goals.contactId))
      .leftJoin(orders, eq(orders.id, goals.orderId))
      .leftJoin(routines, eq(routines.id, goals.routineId))

  app.get(
    '/',
    zValidator(
      'query',
      z.object({
        status: z.enum(['active', 'ended', 'all']).default('all'),
        conversationId: z.uuid().optional(),
        // A follow-up routine's goals, or "none" for ones started in a chat.
        routine: z.union([z.uuid(), z.literal('none')]).optional(),
      }),
    ),
    async (c) => {
      const { status, conversationId, routine } = c.req.valid('query')
      const ended: GoalStatus[] = ['done', 'failed', 'cancelled']
      const rows = await select()
        .where(
          and(
            status === 'active'
              ? eq(goals.status, 'active')
              : status === 'ended'
                ? inArray(goals.status, ended)
                : undefined,
            conversationId ? eq(goals.conversationId, conversationId) : undefined,
            routine === 'none' ? isNull(goals.routineId) : routine ? eq(goals.routineId, routine) : undefined,
          ),
        )
        .orderBy(desc(goals.createdAt))
        .limit(200)
      return c.json(rows.map(toItem))
    },
  )

  // Totals for the Routines page: active now, and how the last 30 days ended.
  // Totals for a follow-up routine (or "none": goals started in a chat): running now, how the last 30 days ended.
  app.get('/stats', zValidator('query', z.object({ routine: z.union([z.uuid(), z.literal('none')]) })), async (c) => {
    const { routine } = c.req.valid('query')
    const scope = routine === 'none' ? sql`g.routine_id is null` : sql`g.routine_id = ${routine}`
    const { rows } = await db.execute<{
      active: number
      done: number
      failed: number
      recovered: string | null
      sold_orders: number
      sold: number
    }>(sql`
      with sold as (
        select distinct o.id, o.total from goals g
        join goal_events e on e.goal_id = g.id and e.kind = 'messaged' and e.created_at > now() - interval '30 days'
        left join conversations c on c.id = g.conversation_id
        join orders o on o.contact_id = coalesce(g.contact_id, c.contact_id) and o.status <> 'cancelled'
          and o.created_at > e.created_at and o.created_at < e.created_at + interval '7 days'
          and o.id is distinct from g.order_id
        where ${scope}
      )
      select
        (count(*) filter (where g.status = 'active'))::int as active,
        (count(*) filter (where g.status = 'done' and g.completed_at > now() - interval '30 days'))::int as done,
        (count(*) filter (where g.status = 'failed' and g.completed_at > now() - interval '30 days'))::int as failed,
        (select sum(o.total) from goals p join orders o on o.id = p.order_id
          where p.id = any(array_agg(g.id)) and p.status = 'done' and p.outcome = 'Paid'
            and p.completed_at > now() - interval '30 days') as recovered,
        -- New orders (not the one a reminder was about) placed within a week of a message it sent, last 30 days.
        (select count(*) from sold)::int as sold_orders,
        (select coalesce(sum(total), 0) from sold)::float as sold
      from goals g where ${scope}`)
    const row = rows[0]
    return c.json({
      active: row?.active ?? 0,
      done: row?.done ?? 0,
      failed: row?.failed ?? 0,
      paid: Number(row?.recovered ?? 0),
      soldOrders: row?.sold_orders ?? 0,
      sold: row?.sold ?? 0,
    })
  })

  app.get('/:id', async (c) => {
    const [row] = await select().where(eq(goals.id, c.req.param('id')))
    if (!row) return c.json({ error: 'Goal not found' }, 404)
    const events = await db
      .select()
      .from(goalEvents)
      .where(eq(goalEvents.goalId, row.goal.id))
      .orderBy(goalEvents.createdAt)
    return c.json({
      ...toItem(row),
      events: events.map(
        (e): GoalEventItem => ({
          id: e.id,
          kind: e.kind,
          detail: e.detail,
          hasTrace: Boolean(e.aiTraceId),
          traceMessageId: e.messageId,
          createdAt: e.createdAt.toISOString(),
        }),
      ),
    } satisfies GoalItem)
  })

  // "Why?" for a goal step that sent no message (it waited, finished or gave up).
  app.get('/events/:id/explain', async (c) => {
    const [event] = await db
      .select({ traceId: goalEvents.aiTraceId })
      .from(goalEvents)
      .where(eq(goalEvents.id, c.req.param('id')))
    if (!event?.traceId) return c.json({ error: 'No AI trace for this step' }, 404)
    const explained = await explainTrace(event.traceId)
    return explained ? c.json(explained) : c.json({ error: 'The trace is no longer available' }, 404)
  })

  // A teammate gives the AI an objective for a chat, e.g. "get the wholesale quote accepted".
  app.post('/', zValidator('json', createGoalBody), async (c) => {
    if (!c.get('ability').can('update', 'Conversation')) return forbidden(c)
    const { conversationId, objective, checkInHours, maxMessages, days } = c.req.valid('json')
    const [conversation] = await db
      .select({ contactId: conversations.contactId })
      .from(conversations)
      .where(eq(conversations.id, conversationId))
    if (!conversation) return c.json({ error: 'Conversation not found' }, 404)
    const goal = await beginFollowUp({
      kind: 'custom',
      objective,
      conversationId,
      contactId: conversation.contactId,
      nextCheckAt: new Date(Date.now() + checkInHours * 3_600_000),
      maxAttempts: maxMessages,
      gapHours: Math.max(checkInHours, 4),
      deadlineAt: new Date(Date.now() + days * 86_400_000),
      createdBy: 'user',
      createdByUserId: c.get('user').id,
    })
    return c.json({ id: goal?.id }, 201)
  })

  app.post('/:id/stop', async (c) => {
    if (!c.get('ability').can('update', 'Conversation')) return forbidden(c)
    const ended = await endFollowUp(c.req.param('id'), {
      status: 'cancelled',
      outcome: `Stopped by ${c.get('user').name}`,
    })
    return ended ? c.json({ ok: true }) : c.json({ error: 'This goal already ended' }, 409)
  })

  return app
}
