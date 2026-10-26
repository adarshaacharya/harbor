import { randomBytes } from 'node:crypto'
import { zValidator } from '@hono/zod-validator'
import { conversations, type Db, desc, eq, inboxes, sql } from '@omni/db'
import { createWidgetInboxBody, type InboxItem, updateInboxBody } from '@omni/shared'
import { Hono } from 'hono'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

type Stats = { chats30d: number; lastMessageAt: Date | string | null }

const toItem = (row: typeof inboxes.$inferSelect, stats?: Stats): InboxItem => ({
  id: row.id,
  channel: row.channel,
  name: row.name,
  externalAccountId: row.externalAccountId,
  aiEnabled: row.aiEnabled,
  config: row.config,
  createdAt: row.createdAt.toISOString(),
  chats30d: stats?.chats30d ?? 0,
  lastMessageAt: stats?.lastMessageAt ? new Date(stats.lastMessageAt).toISOString() : null,
})

export function inboxRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()

  app.get('/', async (c) => {
    const rows = await db
      .select({
        inbox: inboxes,
        chats30d: sql<number>`(count(${conversations.id}) filter (where ${conversations.lastMessageAt} > now() - interval '30 days'))::int`,
        lastMessageAt: sql<string | null>`max(${conversations.lastMessageAt})`,
      })
      .from(inboxes)
      .leftJoin(conversations, eq(conversations.inboxId, inboxes.id))
      .groupBy(inboxes.id)
      .orderBy(desc(inboxes.createdAt))
    return c.json(rows.map((r) => toItem(r.inbox, r)))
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

  /** Turn AI replies on or off for a whole channel, or rename it. */
  app.patch('/:id', can('update', 'Inbox'), zValidator('json', updateInboxBody), async (c) => {
    const [row] = await db
      .update(inboxes)
      .set(c.req.valid('json'))
      .where(eq(inboxes.id, c.req.param('id')))
      .returning()
    if (!row) return c.json({ error: 'Channel not found' }, 404)
    return c.json(toItem(row))
  })

  return app
}
