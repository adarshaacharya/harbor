import { conversations, type Db, eq, messages } from '@omni/db'
import { type Attachment, fileKind, QUEUES, type SendMessageJob, type SentTemplate } from '@omni/shared'
import { mimeTypeOf } from '@omni/storage'
import type { PgBoss } from 'pg-boss'

/** A teammate's photos and files as a message's attachments, each typed the way the channel shows it. */
export const messageAttachments = (images: string[], files: { path: string; name: string }[] = []): Attachment[] => [
  ...images.map((url) => ({ type: 'image', url, mimeType: mimeTypeOf(url) })),
  ...files.map((f) => ({
    type: fileKind(mimeTypeOf(f.path)),
    url: f.path,
    mimeType: mimeTypeOf(f.path),
    name: f.name,
  })),
]

/** Stores a teammate's message as pending and queues it; the worker delivers it with retries. */
export async function queueTeammateMessage(
  { db, boss }: { db: Db; boss: PgBoss },
  conversationId: string,
  text: string,
  userId: string,
  {
    images = [],
    files = [],
    template,
  }: { images?: string[]; files?: { path: string; name: string }[]; template?: SentTemplate } = {},
) {
  const [message] = await db
    .insert(messages)
    .values({
      conversationId,
      direction: 'outbound',
      senderType: 'user',
      senderUserId: userId,
      content: text,
      attachments: messageAttachments(images, files),
      template,
      status: 'pending',
    })
    .returning({ id: messages.id })
  if (!message) throw new Error('message insert failed')

  await db.update(conversations).set({ lastMessageAt: new Date() }).where(eq(conversations.id, conversationId))
  await boss.send(QUEUES.sendMessage, { messageId: message.id } satisfies SendMessageJob, { retryLimit: 3 })
  return message
}
