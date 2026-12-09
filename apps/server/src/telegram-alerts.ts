import { escapeTelegram, type TelegramButton, telegram } from '@harbor/channels'
import {
  and,
  approvals,
  type Db,
  decryptSecret,
  desc,
  eq,
  interruptsNow,
  loadNotifications,
  notifications,
  ownerQuestions,
  telegramBots,
  telegramLinks,
} from '@harbor/db'
import { publicUrl as base } from '@harbor/env'
import { describeNotification, notificationPath } from '@harbor/shared'

const publicUrl = () => base

/**
 * Sends a new bell item to its owner's Telegram, when they linked one in that shop. A new order awaiting
 * approval gets a Confirm button; everything gets a link into the app.
 */
export async function telegramNotification(db: Db, notificationId: string) {
  const [row] = await db
    .select({
      userId: notifications.userId,
      shopId: notifications.shopId,
      orderId: notifications.orderId,
      approvalId: notifications.approvalId,
    })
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
  // Only urgent items message the teammate; the rest wait in the bell and the morning brief.
  if (!bot || !item || !(await interruptsNow(db, row.shopId, item.kind))) return
  const { title, body } = describeNotification(item)
  const buttons: TelegramButton[] = []
  if (item.kind === 'order' && row.orderId) buttons.push({ text: '✅ Confirm order', data: `confirm:${row.orderId}` })
  // A held draft or action: approve or discard it from Telegram.
  let draft = ''
  if (item.kind === 'approval' && row.approvalId) {
    const [pending] = await db
      .select({ id: approvals.id, text: approvals.text })
      .from(approvals)
      .where(and(eq(approvals.id, row.approvalId), eq(approvals.status, 'pending')))
    if (pending) {
      buttons.push(
        { text: '✅ Approve', data: `approve:${pending.id}` },
        { text: 'Discard', data: `reject:${pending.id}` },
      )
      if (pending.text) draft = `\n\n<i>${escapeTelegram(pending.text.slice(0, 900))}</i>`
    }
  }
  // A question: a Reply to this message is the answer (the worker finds it by the tag), or Send it sends the AI's draft.
  const [question] =
    item.kind === 'question' && item.conversation
      ? await db
          .select({ id: ownerQuestions.id, draft: ownerQuestions.draft })
          .from(ownerQuestions)
          .where(and(eq(ownerQuestions.conversationId, item.conversation.id), eq(ownerQuestions.status, 'pending')))
          .orderBy(desc(ownerQuestions.createdAt))
          .limit(1)
      : []
  if (question?.draft) buttons.push({ text: '✅ Send it', data: `senddraft:${question.id}` })
  buttons.push({ text: 'Open', url: `${publicUrl()}${notificationPath(item)}` })
  let text = `<b>${escapeTelegram(title)}</b>${draft || (body ? `\n${escapeTelegram(body)}` : '')}`
  if (question?.draft) text += `\n\nIt would reply: <i>${escapeTelegram(question.draft.slice(0, 900))}</i>`
  if (question)
    text += `\n\n↩️ <i>${question.draft ? 'Or reply to this message with what to change.' : 'Reply to this message with your answer.'}</i> #Q${question.id.slice(0, 8)}`
  await telegram.sendMessage(decryptSecret(bot.tokenEncrypted), link.chatId, text, [buttons])
}
