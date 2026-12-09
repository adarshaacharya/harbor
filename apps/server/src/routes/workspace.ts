import { syncShopSchedules } from '@harbor/ai'
import {
  type Db,
  eq,
  getWorkspace,
  organizations,
  requireShopId,
  shopPageClickCounts,
  workspaceSettings,
} from '@harbor/db'
import { log } from '@harbor/log'
import { shopTaxBody, workspaceSettingsBody } from '@harbor/shared'
import { deleteUpload } from '@harbor/storage'
import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { z } from 'zod'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

export function workspaceRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()

  app.get('/', async (c) => c.json(await getWorkspace(db)))

  // How often each link on the shop page was opened, by link id.
  app.get('/shop-page/clicks', async (c) => c.json(await shopPageClickCounts(db)))

  // Sales tax on orders and invoices (null: none). Changing it affects new orders and changes, not past ones.
  app.get('/tax', async (c) => {
    const [row] = await db.select({ tax: workspaceSettings.tax }).from(workspaceSettings)
    return c.json({ tax: row?.tax ?? null })
  })
  app.put(
    '/tax',
    can('update', 'Workspace'),
    zValidator('json', z.object({ tax: shopTaxBody.nullable() })),
    async (c) => {
      const { tax } = c.req.valid('json')
      await db
        .insert(workspaceSettings)
        .values({ tax })
        .onConflictDoUpdate({ target: workspaceSettings.shopId, set: { tax } })
      return c.json({ tax })
    },
  )

  app.patch('/', can('update', 'Workspace'), zValidator('json', workspaceSettingsBody), async (c) => {
    const before = await getWorkspace(db)
    const { logo, ...body } = c.req.valid('json')
    if (Object.keys(body).length) await db.update(workspaceSettings).set(body)
    // Routine schedules run on the shop's clock.
    if (body.timezone && body.timezone !== before.timezone) await syncShopSchedules()
    // The shop switcher shows the organization's name.
    // A replaced logo is only the shop's, so its old file goes.
    if (logo !== undefined && before.logo && before.logo !== logo) {
      await deleteUpload(before.logo).catch((err) => log.error('[uploads]', err.message))
    }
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
