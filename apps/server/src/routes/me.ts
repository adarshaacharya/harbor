import { and, type Db, eq, ne, sessions, users } from '@harbor/db'
import { firstPasswordBody } from '@harbor/shared'
import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { type AuthEnv, auth } from '../auth.ts'

/** The signed-in person's own account. */
export function meRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()

  // First sign-in with a password someone else set: they choose their own, without typing the old one again.
  app.post('/password', zValidator('json', firstPasswordBody), async (c) => {
    const { id } = c.get('user')
    const [me] = await db.select({ must: users.mustChangePassword }).from(users).where(eq(users.id, id))
    if (!me?.must) return c.json({ error: 'Change your password in Settings → Profile' }, 403)
    const context = await auth.$context
    await context.internalAdapter.updatePassword(id, await context.password.hash(c.req.valid('json').password))
    await db.update(users).set({ mustChangePassword: false }).where(eq(users.id, id))
    // Other devices signed in with the temporary password are signed out; this one stays.
    const current = await auth.api.getSession({ headers: c.req.raw.headers })
    if (current) await db.delete(sessions).where(and(eq(sessions.userId, id), ne(sessions.id, current.session.id)))
    return c.json({ ok: true })
  })

  return app
}
