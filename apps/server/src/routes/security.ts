import { and, type Db, desc, eq, gt, ne, securityEvents, sessions, users } from '@harbor/db'
import type { SecurityEvent, SignIn } from '@harbor/shared'
import { Hono } from 'hono'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

/** The shop's security log, newest first: who looked at which saved key, and when. Owners and admins. */
export function securityRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()

  // Your own sign-ins. Served here rather than by Better Auth's list, which needs a sign-in from the last day and
  // sends every session's token to the browser; these never leave the server.
  const mine = (userId: string) => and(eq(sessions.userId, userId), gt(sessions.expiresAt, new Date()))
  app.get('/sessions', async (c) => {
    const rows = await db
      .select({
        id: sessions.id,
        userAgent: sessions.userAgent,
        ipAddress: sessions.ipAddress,
        createdAt: sessions.createdAt,
        updatedAt: sessions.updatedAt,
      })
      .from(sessions)
      .where(mine(c.get('user').id))
      .orderBy(desc(sessions.updatedAt))
    return c.json(
      rows.map(
        (r): SignIn => ({
          id: r.id,
          userAgent: r.userAgent,
          ipAddress: r.ipAddress,
          signedInAt: r.createdAt.toISOString(),
          activeAt: r.updatedAt.toISOString(),
          current: r.id === c.get('sessionId'),
        }),
      ),
    )
  })
  app.delete('/sessions/:id', async (c) => {
    const id = c.req.param('id')
    if (id === c.get('sessionId')) return c.json({ error: 'Use Sign out for this device' }, 400)
    await db.delete(sessions).where(and(eq(sessions.id, id), eq(sessions.userId, c.get('user').id)))
    return c.json({ ok: true })
  })
  app.post('/sessions/sign-out-others', async (c) => {
    await db.delete(sessions).where(and(eq(sessions.userId, c.get('user').id), ne(sessions.id, c.get('sessionId'))))
    return c.json({ ok: true })
  })

  app.get('/events', can('update', 'Workspace'), async (c) => {
    const rows = await db
      .select({
        id: securityEvents.id,
        action: securityEvents.action,
        target: securityEvents.target,
        ipAddress: securityEvents.ipAddress,
        createdAt: securityEvents.createdAt,
        who: users.name,
      })
      .from(securityEvents)
      .leftJoin(users, eq(users.id, securityEvents.userId))
      .orderBy(desc(securityEvents.createdAt))
      .limit(100)
    return c.json(
      rows.map(
        (r): SecurityEvent => ({
          id: r.id,
          action: r.action,
          target: r.target,
          ipAddress: r.ipAddress,
          who: r.who ?? 'Someone who left the team',
          at: r.createdAt.toISOString(),
        }),
      ),
    )
  })
  return app
}
