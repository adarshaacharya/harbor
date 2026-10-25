import { randomBytes } from 'node:crypto'
import { zValidator } from '@hono/zod-validator'
import { type Db, desc, inboxes } from '@omni/db'
import { createWidgetInboxBody, type InboxItem } from '@omni/shared'
import { Hono } from 'hono'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

const toItem = (row: typeof inboxes.$inferSelect): InboxItem => ({
  id: row.id,
  channel: row.channel,
  name: row.name,
  externalAccountId: row.externalAccountId,
  aiEnabled: row.aiEnabled,
  config: row.config,
  createdAt: row.createdAt.toISOString(),
})

export function inboxRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()

  app.get('/', async (c) => {
    const rows = await db.select().from(inboxes).orderBy(desc(inboxes.createdAt))
    return c.json(rows.map(toItem))
  })

  // A widget inbox is identified by a public key that goes into the embed snippet.
  app.post('/widget', can('create', 'Inbox'), zValidator('json', createWidgetInboxBody), async (c) => {
    const { name, greeting, color } = c.req.valid('json')
    const [row] = await db
      .insert(inboxes)
      .values({
        channel: 'widget',
        name,
        externalAccountId: `wk_${randomBytes(12).toString('base64url')}`,
        config: { greeting, color },
      })
      .returning()
    if (!row) return c.json({ error: 'Could not create the widget' }, 500)
    return c.json(toItem(row), 201)
  })

  return app
}
