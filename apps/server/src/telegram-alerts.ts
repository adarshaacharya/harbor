import { escapeTelegram, type TelegramButton, telegram } from '@omni/channels'
import {
  and,
  approvals,
  type Db,
  decryptSecret,
  desc,
  eq,
  loadNotifications,
  notifications,
  ownerQuestions,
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
  // A held draft or action: approve or discard it from Telegram.
  let draft = ''
  if (item.kind === 'approval' && item.conversation) {
    const [pending] = await db
      .select({ id: approvals.id, text: approvals.text })
      .from(approvals)
      .where(and(eq(approvals.conversationId, item.conversation.id), eq(approvals.status, 'pending')))
      .orderBy(desc(approvals.createdAt))
      .limit(1)
    if (pending) {
      buttons.push(
        { text: '✅ Approve', data: `approve:${pending.id}` },
        { text: 'Discard', data: `reject:${pending.id}` },
      )
      if (pending.text) draft = `\n\n<i>${escapeTelegram(pending.text.slice(0, 900))}</i>`
    }
  }
  buttons.push({ text: 'Open', url: `${publicUrl()}${notificationPath(item)}` })
  let text = `<b>${escapeTelegram(title)}</b>${draft || (body ? `\n${escapeTelegram(body)}` : '')}`
  // A question: a Reply to this message is the answer (the worker finds it by the tag).
  if (item.kind === 'question' && item.conversation) {
    const [question] = await db
      .select({ id: ownerQuestions.id })
      .from(ownerQuestions)
      .where(and(eq(ownerQuestions.conversationId, item.conversation.id), eq(ownerQuestions.status, 'pending')))
      .orderBy(desc(ownerQuestions.createdAt))
      .limit(1)
    if (question) text += `\n\n↩️ <i>Reply to this message with your answer.</i> #Q${question.id.slice(0, 8)}`
  }
  await telegram.sendMessage(decryptSecret(bot.tokenEncrypted), link.chatId, text, [buttons])
}
