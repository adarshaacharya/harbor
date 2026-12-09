import type { Db } from '@harbor/db'
import { Hono } from 'hono'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'
import { systemChecks } from '../system-checks.ts'

/** Settings → System: is each part of the install working? */
export function systemRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()

  app.get('/', can('update', 'Workspace'), async (c) => {
    const checks = await systemChecks(db)
    return c.json({ checks, checkedAt: new Date().toISOString() })
  })

  return app
}
