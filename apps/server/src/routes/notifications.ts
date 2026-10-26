import { zValidator } from '@hono/zod-validator'
import {
  and,
  contacts,
  conversations,
  type Db,
  desc,
  eq,
  inboxes,
  isNull,
  markNotificationsRead,
  notifications,
  orders,
  sql,
  users,
} from '@omni/db'
import { markNotificationsReadBody, type NotificationItem, type NotificationList } from '@omni/shared'
import { Hono } from 'hono'
import type { AuthEnv } from '../auth.ts'

const LIMIT = 50

/** The signed-in teammate's bell: mentions, assignments, AI handovers and new AI orders. */
export function notificationRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()

  app.get('/', async (c) => {
    const userId = c.get('user').id
    const rows = await db
      .select({
        n: notifications,
        actorName: users.name,
        contactName: contacts.name,
        channel: inboxes.channel,
        orderNumber: orders.number,
      })
      .from(notifications)
      .leftJoin(users, eq(users.id, notifications.actorUserId))
      .leftJoin(conversations, eq(conversations.id, notifications.conversationId))
      .leftJoin(contacts, eq(contacts.id, conversations.contactId))
      .leftJoin(inboxes, eq(inboxes.id, conversations.inboxId))
      .leftJoin(orders, eq(orders.id, notifications.orderId))
      .where(eq(notifications.userId, userId))
      .orderBy(desc(notifications.createdAt))
      .limit(LIMIT)

    const [counted] = await db
      .select({ unread: sql<number>`count(*)::int` })
      .from(notifications)
      .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)))

    const items: NotificationItem[] = rows.map(({ n, actorName, contactName, channel, orderNumber }) => ({
      id: n.id,
      kind: n.kind,
      actor: { type: n.actorType, name: actorName },
      conversation: n.conversationId && channel ? { id: n.conversationId, contactName, channel } : null,
      order: n.orderId && orderNumber !== null ? { id: n.orderId, number: orderNumber } : null,
      body: n.body,
      read: n.readAt !== null,
      createdAt: n.createdAt.toISOString(),
    }))
    return c.json({ items, unread: counted?.unread ?? 0 } satisfies NotificationList)
  })

  app.post('/read', zValidator('json', markNotificationsReadBody), async (c) => {
    await markNotificationsRead(db, c.get('user').id, c.req.valid('json').ids)
    return c.json({ ok: true })
  })

  return app
}
