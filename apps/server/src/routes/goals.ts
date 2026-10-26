import { zValidator } from '@hono/zod-validator'
import { explainTrace, runTodaysRound } from '@omni/ai'
import {
  aiSettings,
  and,
  contacts,
  conversations,
  type Db,
  desc,
  endGoal,
  eq,
  getAiSettings,
  getAutopilot,
  goalEvents,
  goals,
  inArray,
  opsRounds,
  orders,
  sql,
  startGoal,
} from '@omni/db'
import {
  autopilotSettingsBody,
  createGoalBody,
  type GoalEventItem,
  type GoalItem,
  type GoalStatus,
  type OpsRound,
} from '@omni/shared'
import { Hono } from 'hono'
import { z } from 'zod'
import type { AuthEnv } from '../auth.ts'
import { can, forbidden } from '../authorize.ts'

const goalColumns = {
  goal: goals,
  contactName: contacts.name,
  orderNumber: orders.number,
}

type Row = { goal: typeof goals.$inferSelect; contactName: string | null; orderNumber: number | null }

const toItem = ({ goal: g, contactName, orderNumber }: Row): GoalItem => ({
  id: g.id,
  kind: g.kind,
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

/** Autopilot: goals the AI works on across hours and days, and the rules that start them. */
export function goalRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()

  const select = () =>
    db
      .select(goalColumns)
      .from(goals)
      .leftJoin(contacts, eq(contacts.id, goals.contactId))
      .leftJoin(orders, eq(orders.id, goals.orderId))

  app.get(
    '/',
    zValidator(
      'query',
      z.object({ status: z.enum(['active', 'ended', 'all']).default('all'), conversationId: z.uuid().optional() }),
    ),
    async (c) => {
      const { status, conversationId } = c.req.valid('query')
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
          ),
        )
        .orderBy(desc(goals.createdAt))
        .limit(200)
      return c.json(rows.map(toItem))
    },
  )

  // Totals for the Autopilot page: active now, and how the last 30 days ended.
  app.get('/stats', async (c) => {
    const { rows } = await db.execute<{ active: number; done: number; failed: number; recovered: string | null }>(sql`
      select
        (count(*) filter (where status = 'active'))::int as active,
        (count(*) filter (where status = 'done' and completed_at > now() - interval '30 days'))::int as done,
        (count(*) filter (where status = 'failed' and completed_at > now() - interval '30 days'))::int as failed,
        (select sum(o.total) from goals g join orders o on o.id = g.order_id
          where g.kind = 'collect_payment' and g.status = 'done' and g.outcome = 'Paid'
            and g.completed_at > now() - interval '30 days') as recovered
      from goals`)
    const row = rows[0]
    return c.json({
      active: row?.active ?? 0,
      done: row?.done ?? 0,
      failed: row?.failed ?? 0,
      paid: Number(row?.recovered ?? 0),
    })
  })

  app.get('/autopilot', async (c) => c.json(await getAutopilot(db)))

  // The latest morning rounds, newest first.
  app.get('/rounds', async (c) => {
    const rows = await db.select().from(opsRounds).orderBy(desc(opsRounds.createdAt)).limit(7)
    return c.json(
      rows.map(
        (r): OpsRound => ({
          id: r.id,
          ranOn: r.ranOn,
          status: r.status,
          report: r.report,
          actions: r.actions,
          hasTrace: Boolean(r.aiTraceId),
          createdAt: r.createdAt.toISOString(),
        }),
      ),
    )
  })

  // "Run now": today's round again, waiting for the result (about half a minute).
  app.post('/rounds/run', can('update', 'Workspace'), async (c) => {
    const round = await runTodaysRound({ again: true })
    return round ? c.json({ ok: true }) : c.json({ error: 'A round is already running' }, 409)
  })

  app.get('/rounds/:id/explain', async (c) => {
    const [round] = await db
      .select({ traceId: opsRounds.aiTraceId })
      .from(opsRounds)
      .where(eq(opsRounds.id, c.req.param('id')))
    if (!round?.traceId) return c.json({ error: 'No AI trace for this round' }, 404)
    const explained = await explainTrace(round.traceId)
    return explained ? c.json(explained) : c.json({ error: 'The trace is no longer available' }, 404)
  })

  app.put('/autopilot', can('update', 'Workspace'), zValidator('json', autopilotSettingsBody), async (c) => {
    await getAiSettings(db)
    await db.update(aiSettings).set({ autopilot: c.req.valid('json') })
    return c.json(await getAutopilot(db))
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
    const goal = await startGoal(db, {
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
    const ended = await endGoal(db, c.req.param('id'), 'cancelled', `Stopped by ${c.get('user').name}`)
    return ended ? c.json({ ok: true }) : c.json({ error: 'This goal already ended' }, 409)
  })

  return app
}
