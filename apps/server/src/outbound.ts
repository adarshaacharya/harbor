import { conversations, type Db, eq, messages } from '@omni/db'
import { QUEUES, type SendMessageJob, type SentTemplate } from '@omni/shared'
import { mimeTypeOf } from '@omni/storage'
import type { PgBoss } from 'pg-boss'

/** Stores a teammate's message as pending and queues it; the worker delivers it with retries. */
export async function queueTeammateMessage(
  { db, boss }: { db: Db; boss: PgBoss },
  conversationId: string,
  text: string,
  userId: string,
  { images = [], template }: { images?: string[]; template?: SentTemplate } = {},
) {
  const [message] = await db
    .insert(messages)
    .values({
      conversationId,
      direction: 'outbound',
      senderType: 'user',
      senderUserId: userId,
      content: text,
      attachments: images.map((url) => ({ type: 'image', url, mimeType: mimeTypeOf(url) })),
      template,
      status: 'pending',
    })
    .returning({ id: messages.id })
  if (!message) throw new Error('message insert failed')

  await db.update(conversations).set({ lastMessageAt: new Date() }).where(eq(conversations.id, conversationId))
  await boss.send(QUEUES.sendMessage, { messageId: message.id } satisfies SendMessageJob, { retryLimit: 3 })
  return message
}
