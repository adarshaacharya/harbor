import { zValidator } from '@hono/zod-validator'
import { type Db, getWorkspace, workspaceSettings } from '@omni/db'
import { workspaceSettingsBody } from '@omni/shared'
import { Hono } from 'hono'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

export function workspaceRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()

  app.get('/', async (c) => c.json(await getWorkspace(db)))

  app.patch('/', can('update', 'Workspace'), zValidator('json', workspaceSettingsBody), async (c) => {
    await getWorkspace(db)
    await db.update(workspaceSettings).set(c.req.valid('json'))
    return c.json(await getWorkspace(db))
  })

  return app
}
