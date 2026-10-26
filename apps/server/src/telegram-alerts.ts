import { escapeTelegram, type TelegramButton, telegram } from '@omni/channels'
import {
  and,
  type Db,
  decryptSecret,
  eq,
  loadNotifications,
  notifications,
  telegramBots,
  telegramLinks,
} from '@omni/db'
import { describeNotification, notificationPath } from '@omni/shared'

const publicUrl = () => (process.env.PUBLIC_URL ?? 'http://localhost:3000').replace(/\/$/, '')

/**
 * Sends a new bell item to its owner's Telegram, when they linked one in that shop. A new order awaiting
 * approval gets a Confirm button; everything gets a link into the app.
 */
export async function telegramNotification(db: Db, notificationId: string) {
  const [row] = await db
    .select({ userId: notifications.userId, shopId: notifications.shopId, orderId: notifications.orderId })
    .from(notifications)
    .where(eq(notifications.id, notificationId))
  if (!row) return
  const [link] = await db
    .select({ chatId: telegramLinks.chatId })
    .from(telegramLinks)
    .where(and(eq(telegramLinks.shopId, row.shopId), eq(telegramLinks.userId, row.userId)))
  if (!link?.chatId) return
  const [bot] = await db.select().from(telegramBots).where(eq(telegramBots.shopId, row.shopId))
  const [item] = await loadNotifications(db, eq(notifications.id, notificationId), 1)
  if (!bot || !item) return
  const { title, body } = describeNotification(item)
  const buttons: TelegramButton[] = []
  if (item.kind === 'order' && row.orderId) buttons.push({ text: '✅ Confirm order', data: `confirm:${row.orderId}` })
  buttons.push({ text: 'Open', url: `${publicUrl()}${notificationPath(item)}` })
  await telegram.sendMessage(
    decryptSecret(bot.tokenEncrypted),
    link.chatId,
    `<b>${escapeTelegram(title)}</b>${body ? `\n${escapeTelegram(body)}` : ''}`,
    [buttons],
  )
}
