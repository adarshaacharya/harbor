import { zValidator } from '@hono/zod-validator'
import { type Db, workspaceSettings } from '@omni/db'
import { type WorkspaceSettings, workspaceSettingsBody } from '@omni/shared'
import { Hono } from 'hono'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

/** The single settings row, created with defaults the first time it is read. */
export async function getWorkspace(db: Db): Promise<WorkspaceSettings> {
  const [row] = await db.select().from(workspaceSettings)
  if (row) return { name: row.name, currency: row.currency, deliveryFee: row.deliveryFee }
  const [created] = await db.insert(workspaceSettings).values({}).onConflictDoNothing().returning()
  return created
    ? { name: created.name, currency: created.currency, deliveryFee: created.deliveryFee }
    : getWorkspace(db)
}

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
