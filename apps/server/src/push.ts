import {
  and,
  approvals,
  type Db,
  decryptSecret,
  encryptSecret,
  eq,
  inArray,
  interruptsNow,
  loadNotifications,
  notifications,
  pushKeys,
  pushSubscriptions,
  sql,
} from '@harbor/db'
import { env } from '@harbor/env'
import { log } from '@harbor/log'
import { describeNotification, notificationPath, ONE_TAP_APPROVALS } from '@harbor/shared'
import webpush from 'web-push'

export type PushPayload = {
  title: string
  body: string
  url: string
  tag?: string
  /** A held draft: the notification gets Approve (only for kinds safe in one tap) and opens the approve screen. */
  approval?: { id: string; shopId: string; oneTap: boolean }
}

let keys: { publicKey: string; privateKey: string; subject: string } | undefined

/** VAPID keys, created and stored the first time anyone turns on push. */
export async function vapidKeys(db: Db) {
  if (keys) return keys
  let [row] = await db.select().from(pushKeys)
  if (!row) {
    const fresh = webpush.generateVAPIDKeys()
    await db
      .insert(pushKeys)
      .values({ publicKey: fresh.publicKey, privateKeyEncrypted: encryptSecret(fresh.privateKey) })
      .onConflictDoNothing()
    ;[row] = await db.select().from(pushKeys)
  }
  if (!row) throw new Error('push_keys row missing')
  // Push services may contact this address about abuse; the first admin's email is the natural owner.
  const admin = await db.execute<{ email: string }>(
    sql`select email from users where role = 'admin' order by created_at limit 1`,
  )
  const subject = env.PUSH_CONTACT ?? `mailto:${admin.rows[0]?.email ?? 'admin@localhost'}`
  keys = { publicKey: row.publicKey, privateKey: decryptSecret(row.privateKeyEncrypted), subject }
  return keys
}

/** Sends to every device the teammate turned push on for. Expired subscriptions are removed. */
export async function pushToUser(db: Db, userId: string, payload: PushPayload) {
  const subs = await db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, userId))
  if (subs.length === 0) return 0
  const vapid = await vapidKeys(db)
  const gone: string[] = []
  let sent = 0
  await Promise.all(
    subs.map(async (sub) => {
      try {
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          JSON.stringify(payload),
          { vapidDetails: vapid, TTL: 60 * 60, urgency: 'high' },
        )
        sent += 1
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode
        if (status === 404 || status === 410) gone.push(sub.id)
        else log.error('[push] send failed', status ?? (err as Error).message)
      }
    }),
  )
  if (gone.length) await db.delete(pushSubscriptions).where(inArray(pushSubscriptions.id, gone))
  return sent
}

/** Pushes a new bell item to its owner's devices. */
export async function pushNotification(db: Db, notificationId: string) {
  const [item] = await loadNotifications(db, eq(notifications.id, notificationId), 1)
  const [owner] = await db
    .select({ userId: notifications.userId, approvalId: notifications.approvalId, shopId: notifications.shopId })
    .from(notifications)
    .where(eq(notifications.id, notificationId))
  if (!item || !owner || item.read) return
  // Only urgent items buzz the phone; the rest wait in the bell and the morning brief.
  if (!(await interruptsNow(db, owner.shopId, item.kind))) return
  const { title, body } = describeNotification(item)
  // Something held for approval opens its own approve screen; a draft reply can be approved from the notification.
  if (item.kind === 'approval' && owner.approvalId) {
    const [pending] = await db
      .select({ id: approvals.id, kind: approvals.kind, text: approvals.text, shopId: approvals.shopId })
      .from(approvals)
      .where(and(eq(approvals.id, owner.approvalId), eq(approvals.status, 'pending')))
    if (pending) {
      await pushToUser(db, owner.userId, {
        title,
        body: pending.text?.slice(0, 200) || body,
        url: `/approve/${pending.id}`,
        tag: item.id,
        approval: { id: pending.id, shopId: pending.shopId, oneTap: ONE_TAP_APPROVALS.includes(pending.kind) },
      })
      return
    }
  }
  await pushToUser(db, owner.userId, { title, body, url: notificationPath(item), tag: item.id })
}
