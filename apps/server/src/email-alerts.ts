import { type Db, eq, inShop, loadNotifications, notifications, schema } from '@harbor/db'
import { emailConfigured, publicUrl } from '@harbor/env'
import { log } from '@harbor/log'
import { sendMail } from '@harbor/mail'
import { describeNotification, type NotificationKind, notificationPath } from '@harbor/shared'

/** What's worth an email: work waiting on this person, not every bell item. */
const EMAILED = new Set<NotificationKind>(['assigned', 'handover', 'approval', 'question'])
/** Someone working in the app sees the bell; only what stays unread this long becomes an email. */
const WAIT_MS = 5 * 60_000

/** After a while, emails a new bell item its owner still hasn't read, when the install can send email. */
export function emailNotificationLater(db: Db, notificationId: string) {
  if (!emailConfigured) return
  setTimeout(() => {
    emailNotification(db, notificationId).catch((err) => log.error('[email-alerts]', err.message))
  }, WAIT_MS).unref()
}

async function emailNotification(db: Db, notificationId: string) {
  const [row] = await db
    .select({ userId: notifications.userId, shopId: notifications.shopId, readAt: notifications.readAt })
    .from(notifications)
    .where(eq(notifications.id, notificationId))
  if (!row || row.readAt) return
  const [user] = await db
    .select({ email: schema.users.email, name: schema.users.name, emailAlerts: schema.users.emailAlerts })
    .from(schema.users)
    .where(eq(schema.users.id, row.userId))
  if (!user?.emailAlerts) return
  await inShop(row.shopId, async () => {
    const [item] = await loadNotifications(db, eq(notifications.id, notificationId), 1)
    if (!item || !EMAILED.has(item.kind)) return
    const { title, body } = describeNotification(item)
    await sendMail({
      to: user.email,
      subject: title,
      lines: [`Hi ${user.name.split(' ')[0] || 'there'},`, title + (body ? `: ${body}` : '.')],
      action: { label: 'Open', url: `${publicUrl}${notificationPath(item)}` },
    })
  })
}
