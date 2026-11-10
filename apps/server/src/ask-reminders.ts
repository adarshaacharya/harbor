import { askIsWaiting } from '@omni/ai'
import { escapeTelegram, telegram } from '@omni/channels'
import { and, type Db, decryptSecret, eq, inShop, telegramBots, telegramLinks } from '@omni/db'
import { publicUrl } from '@omni/env'
import { log } from '@omni/log'
import type { UIMessage } from 'ai'
import { pushToUser } from './push.ts'

const REMIND_AFTER_MS = 3 * 60_000

/** What the chat's last reply leaves waiting for the owner: a change card or a plan, with the run it paused. */
export function waitingIn(messages: UIMessage[]): { runId: string; title: string } | null {
  const last = messages.findLast((m) => m.role === 'assistant')
  for (const part of [...(last?.parts ?? [])].reverse()) {
    const p = part as {
      type: string
      state?: string
      approval?: { id?: string }
      input?: { title?: unknown }
      data?: { runId?: string; resumed?: boolean; suspendPayload?: { title?: string } }
    }
    const id = p.state === 'approval-requested' ? p.approval?.id : undefined
    if (id?.includes('::')) {
      const title = typeof p.input?.title === 'string' ? p.input.title : 'A change'
      return { runId: id.slice(0, id.lastIndexOf('::')), title }
    }
    if (p.type === 'data-tool-call-suspended' && p.data?.runId && !p.data.resumed) {
      return { runId: p.data.runId, title: `Plan: ${p.data.suspendPayload?.title ?? 'a big job'}` }
    }
  }
  return null
}

/**
 * When an Ask chat ends on a card or plan, checks back in a few minutes and, if it still waits, tells the teammate
 * on their phone (push) and Telegram, with a link that reopens the chat. Kept in memory: a restart drops the
 * reminder, never the card.
 */
export function remindIfAskWaits(
  db: Db,
  chat: { shopId: string; userId: string; agentKey: string; chatId: string; messages: UIMessage[] },
) {
  const waiting = waitingIn(chat.messages)
  if (!waiting) return
  setTimeout(() => {
    inShop(chat.shopId, async () => {
      if (!(await askIsWaiting({ userId: chat.userId, agentKey: chat.agentKey, chat: chat.chatId }, waiting.runId)))
        return
      const url = `/inbox?ask=${chat.chatId}`
      await pushToUser(db, chat.userId, {
        title: 'Ask is waiting for your OK',
        body: waiting.title,
        url,
        tag: `ask:${waiting.runId}`,
      })
      const [link] = await db
        .select({ chatId: telegramLinks.chatId })
        .from(telegramLinks)
        .where(and(eq(telegramLinks.shopId, chat.shopId), eq(telegramLinks.userId, chat.userId)))
      const [bot] = await db.select().from(telegramBots).where(eq(telegramBots.shopId, chat.shopId))
      if (link?.chatId && bot) {
        await telegram.sendMessage(
          decryptSecret(bot.tokenEncrypted),
          link.chatId,
          `<b>Ask is waiting for your OK</b>\n${escapeTelegram(waiting.title)}`,
          [[{ text: 'Open', url: `${publicUrl}${url}` }]],
        )
      }
    }).catch((err) => log.warn('[ask] reminder not sent:', err instanceof Error ? err.message : err))
  }, REMIND_AFTER_MS).unref()
}
