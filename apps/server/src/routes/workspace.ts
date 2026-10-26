import { zValidator } from '@hono/zod-validator'
import { type Db, eq, getWorkspace, organizations, requireShopId, workspaceSettings } from '@omni/db'
import { workspaceSettingsBody } from '@omni/shared'
import { Hono } from 'hono'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

export function workspaceRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()

  app.get('/', async (c) => c.json(await getWorkspace(db)))

  app.patch('/', can('update', 'Workspace'), zValidator('json', workspaceSettingsBody), async (c) => {
    await getWorkspace(db)
    const body = c.req.valid('json')
    await db.update(workspaceSettings).set(body)
    // The shop switcher shows the organization's name.
    if (body.name) await db.update(organizations).set({ name: body.name }).where(eq(organizations.id, requireShopId()))
    return c.json(await getWorkspace(db))
  })

  return app
}
