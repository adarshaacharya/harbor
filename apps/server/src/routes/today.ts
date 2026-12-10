import { aiActivity, type Db, eq, needsYou, todayData } from '@harbor/db'
import { Hono } from 'hono'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

/** Home's data: the shop's side (demand, bookings, target) and the one "needs you" list, per person. */
export function todayRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()
  app.get('/', can('read', 'Report'), async (c) => c.json(await todayData(db)))

  // Every count of "needs you" (Home, the nav badge, the Ask panel) reads this one list.
  app.get('/needs', can('read', 'Report'), async (c) => c.json(await needsYou(db, { userId: c.get('user').id })))

  // "Looks fine" on a stopped reply: it leaves the list.
  app.post('/stopped/:id/fine', can('read', 'Report'), async (c) => {
    await db
      .update(aiActivity)
      .set({ reviewedAt: new Date(), reviewedByUserId: c.get('user').id })
      .where(eq(aiActivity.id, c.req.param('id')))
    return c.json({ ok: true })
  })
  return app
}
