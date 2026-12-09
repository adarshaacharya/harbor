import { and, type Db, eq, messages, sql } from '@harbor/db'
import { type Attachment, attachmentLabel } from '@harbor/shared'

const HEAD = 80
const TAIL = 120

/** A long message as its start and its end: which message it was, and the question it usually ends with. */
export function shortText(text: string) {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length <= HEAD + TAIL ? flat : `${flat.slice(0, HEAD).trimEnd()} … ${flat.slice(-TAIL).trimStart()}`
}

/**
 * A customer's reaction as the attachment it is stored as: the emoji and the words of the message it is on, read
 * here from the chat (the channel only gives that message's id). Unknown when it was before this chat was stored.
 */
export async function reactionAttachment(db: Db, to: string, emoji: string): Promise<Attachment> {
  const [target] = await db
    .select({ content: messages.content, attachments: messages.attachments })
    .from(messages)
    .where(eq(messages.externalId, to))
  const words =
    target &&
    (target.content.trim() || target.attachments.map((a) => a.card?.title ?? attachmentLabel(a.type)).join(', '))
  return { type: 'reaction', emoji, reaction: { to, ...(words && { text: shortText(words) }) } }
}

/**
 * The customer's earlier reactions to this message no longer stand: they took it back, or reacted again (chat apps
 * keep only the latest). Kept for the record, marked removed.
 */
export async function takeBackReactions(db: Db, to: string) {
  await db
    .update(messages)
    .set({ attachments: sql`jsonb_set(${messages.attachments}, '{0,reaction,removed}', 'true')` })
    .where(
      and(
        eq(messages.senderType, 'contact'),
        sql`${messages.attachments} @> ${JSON.stringify([{ type: 'reaction', reaction: { to } }])}::jsonb`,
        sql`not ${messages.attachments} @> '[{"reaction":{"removed":true}}]'::jsonb`,
      ),
    )
}
