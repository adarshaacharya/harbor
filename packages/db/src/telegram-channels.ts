import { eq } from 'drizzle-orm'
import type { Db } from './index.ts'
import { telegramChannels } from './schema.ts'

/** What Telegram says when the shop's bot is added to, changed in or removed from a channel (my_chat_member). */
export type TelegramChannelChange = {
  chat: { id: number; type: string; title?: string; username?: string }
  new_chat_member: { status: string; can_post_messages?: boolean }
}

/**
 * The bot made an admin of a channel (the owner's way to connect one for posts), its rights changed, or it was
 * removed: the shop's list of Telegram channels follows. Run inside the shop.
 */
export async function telegramChannelChanged(db: Db, { chat, new_chat_member: member }: TelegramChannelChange) {
  if (chat.type !== 'channel') return
  const chatId = String(chat.id)
  if (member.status !== 'administrator') {
    await db.delete(telegramChannels).where(eq(telegramChannels.chatId, chatId))
    return
  }
  const values = {
    title: chat.title || 'Telegram channel',
    username: chat.username ?? null,
    canPost: member.can_post_messages !== false,
    updatedAt: new Date(),
  }
  await db
    .insert(telegramChannels)
    .values({ chatId, ...values })
    .onConflictDoUpdate({ target: [telegramChannels.shopId, telegramChannels.chatId], set: values })
}
