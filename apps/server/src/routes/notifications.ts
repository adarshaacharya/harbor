import { and, type Db, eq, isNull, loadNotifications, markNotificationsRead, notifications, sql } from '@harbor/db'
import { markNotificationsReadBody, type NotificationList } from '@harbor/shared'
import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import type { AuthEnv } from '../auth.ts'

const LIMIT = 50

/** The signed-in teammate's bell: mentions, assignments, AI handovers and new AI orders. */
export function notificationRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()

  app.get('/', async (c) => {
    const userId = c.get('user').id
    const items = await loadNotifications(db, eq(notifications.userId, userId), LIMIT)
    const [counted] = await db
      .select({ unread: sql<number>`count(*)::int` })
      .from(notifications)
      .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)))
    return c.json({ items, unread: counted?.unread ?? 0 } satisfies NotificationList)
  })

  app.post('/read', zValidator('json', markNotificationsReadBody), async (c) => {
    await markNotificationsRead(db, c.get('user').id, c.req.valid('json').ids)
    return c.json({ ok: true })
  })

  return app
}
