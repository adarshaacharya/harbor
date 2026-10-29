import { zValidator } from '@hono/zod-validator'
import { syncShopSchedules } from '@omni/ai'
import { type Db, eq, getWorkspace, organizations, requireShopId, workspaceSettings } from '@omni/db'
import { workspaceSettingsBody } from '@omni/shared'
import { Hono } from 'hono'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

export function workspaceRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()

  app.get('/', async (c) => c.json(await getWorkspace(db)))

  app.patch('/', can('update', 'Workspace'), zValidator('json', workspaceSettingsBody), async (c) => {
    const before = await getWorkspace(db)
    const { logo, ...body } = c.req.valid('json')
    if (Object.keys(body).length) await db.update(workspaceSettings).set(body)
    // Routine schedules run on the shop's clock.
    if (body.timezone && body.timezone !== before.timezone) await syncShopSchedules()
    // The shop switcher shows the organization's name.
    if (body.name || logo !== undefined) {
      await db
        .update(organizations)
        .set({ ...(body.name && { name: body.name }), ...(logo !== undefined && { logo }) })
        .where(eq(organizations.id, requireShopId()))
    }
    return c.json(await getWorkspace(db))
  })

  return app
}
