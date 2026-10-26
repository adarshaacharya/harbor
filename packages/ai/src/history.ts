import { and, type Db, desc, eq, messages, ne } from '@omni/db'
import { type Attachment, attachmentLabel } from '@omni/shared'
import type { ChatTurn } from './index.ts'

const HISTORY_LIMIT = 30

/**
 * "[Customer sent a photo]" / "[Sent 2 photos]": the model cannot see files, but should know they were there.
 * Voice notes with a transcript are given as what was said.
 */
function describeFiles(attachments: Attachment[], fromCustomer: boolean) {
  if (attachments.length === 0) return ''
  const spoken = attachments.filter((a) => a.transcript?.trim())
  if (spoken.length === attachments.length) {
    return spoken
      .map((a) => `[${fromCustomer ? 'Customer sent a voice note' : 'Voice note'}: "${a.transcript?.trim()}"]`)
      .join('\n')
  }
  const label = attachmentLabel(attachments[0]?.type ?? '').toLowerCase()
  const what = attachments.length === 1 ? `a ${label}` : `${attachments.length} ${label}s`
  return fromCustomer ? `[Customer sent ${what}]` : `[Sent ${what}]`
}

/** The latest part of the chat as the model sees it, oldest first. Notes and activity lines stay out. */
export async function chatHistory(db: Db, conversationId: string): Promise<ChatTurn[]> {
  const rows = await db
    .select({ senderType: messages.senderType, content: messages.content, attachments: messages.attachments })
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, conversationId),
        eq(messages.isPrivate, false),
        ne(messages.senderType, 'system'),
      ),
    )
    .orderBy(desc(messages.createdAt))
    .limit(HISTORY_LIMIT)
  return rows
    .reverse()
    .map((m): ChatTurn => {
      const fromCustomer = m.senderType === 'contact'
      const content = [describeFiles(m.attachments, fromCustomer), m.content.trim()].filter(Boolean).join('\n')
      return { role: fromCustomer ? 'user' : 'assistant', content }
    })
    .filter((m) => m.content)
}
