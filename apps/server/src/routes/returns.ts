import { describeReturn, ReturnProblem, receiveReturn } from '@harbor/ai'
import { type Db, desc, eq, returns } from '@harbor/db'
import type { ReturnSummary } from '@harbor/shared'
import { Hono } from 'hono'
import type { PgBoss } from 'pg-boss'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

/** Returns in a chat, and "Got it back" for the team; the Sales agent does the rest. */
export function returnRoutes({ db, boss }: { db: Db; boss: PgBoss }) {
  const app = new Hono<AuthEnv>()

  app.get('/', can('read', 'Conversation'), async (c) => {
    const conversationId = c.req.query('conversationId')
    if (!conversationId) return c.json({ error: 'conversationId is required' }, 400)
    const rows = await db
      .select()
      .from(returns)
      .where(eq(returns.conversationId, conversationId))
      .orderBy(desc(returns.createdAt))
      .limit(10)
    return c.json(
      rows.map(
        (r): ReturnSummary => ({
          id: r.id,
          orderNumber: r.orderNumber,
          what: describeReturn(r),
          state: r.state,
          decidedByAgent: r.decidedBy === 'agent',
          createdAt: r.createdAt.toISOString(),
        }),
      ),
    )
  })

  app.post('/:id/received', can('update', 'Conversation'), async (c) => {
    const user = c.get('user')
    try {
      await receiveReturn(db, boss, c.req.param('id'), { userId: user.id, name: user.name })
    } catch (err) {
      if (err instanceof ReturnProblem) return c.json({ error: err.message }, 409)
      throw err
    }
    return c.json({ ok: true })
  })

  return app
}
