import { and, eq, inArray, isNull, or } from 'drizzle-orm'
import { users } from './auth-schema.ts'
import type { Db } from './index.ts'
import { notifications } from './schema.ts'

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
    .where(or(isNull(users.banned), eq(users.banned, false)))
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
