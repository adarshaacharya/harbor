import type { NotificationItem } from '@harbor/shared'
import { and, desc, eq, inArray, isNull, or, type SQL } from 'drizzle-orm'
import { users } from './auth-schema.ts'
import type { Db } from './index.ts'
import { contacts, conversations, inboxes, notifications, orders } from './schema.ts'
import { isShopMember } from './shops.ts'

export type NotificationInput = Omit<typeof notifications.$inferInsert, 'id' | 'userId' | 'readAt' | 'createdAt'>

/** Adds a bell item for each teammate, never for the person who caused it. */
export async function notifyUsers(db: Db, userIds: string[], input: NotificationInput) {
  const recipients = [...new Set(userIds)].filter((id) => id !== input.actorUserId)
  if (recipients.length === 0) return
  await db.insert(notifications).values(recipients.map((userId) => ({ ...input, userId })))
}

/** Adds a bell item for every active teammate. */
export async function notifyTeam(db: Db, input: NotificationInput) {
  const team = await db
    .select({ id: users.id })
    .from(users)
    .where(and(or(isNull(users.banned), eq(users.banned, false)), isShopMember()))
  await notifyUsers(
    db,
    team.map((u) => u.id),
    input,
  )
}

/** Marks some (or all) of a teammate's notifications read. */
export async function markNotificationsRead(db: Db, userId: string, ids?: string[]) {
  await db
    .update(notifications)
    .set({ readAt: new Date() })
    .where(
      and(
        eq(notifications.userId, userId),
        isNull(notifications.readAt),
        ids ? inArray(notifications.id, ids) : undefined,
      ),
    )
}

/** Bell items with the names they mention, newest first. */
export async function loadNotifications(db: Db, where: SQL | undefined, limit: number): Promise<NotificationItem[]> {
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
    .where(where)
    .orderBy(desc(notifications.createdAt))
    .limit(limit)

  return rows.map(({ n, actorName, contactName, channel, orderNumber }) => ({
    id: n.id,
    kind: n.kind,
    actor: { type: n.actorType, name: actorName },
    conversation: n.conversationId && channel ? { id: n.conversationId, contactName, channel } : null,
    order: n.orderId && orderNumber !== null ? { id: n.orderId, number: orderNumber } : null,
    routineId: n.routineId,
    chatId: n.chatId,
    taskId: n.taskId,
    approvalId: n.approvalId,
    body: n.body,
    read: n.readAt !== null,
    createdAt: n.createdAt.toISOString(),
  }))
}
