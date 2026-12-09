import { type Db, todayData } from '@harbor/db'
import { Hono } from 'hono'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

/** The Today page: what needs a person, ranked, and how the shop did since yesterday. */
export function todayRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()
  app.get('/', can('read', 'Report'), async (c) => c.json(await todayData(db)))
  return app
}
