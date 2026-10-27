import { and, type Db, desc, eq, gt, messages, ne } from '@omni/db'
import { type Attachment, attachmentLabel } from '@omni/shared'
import type { ChatTurn } from './index.ts'

/** Messages the AI reads word for word; older ones reach it through the chat's summary (memory.ts). */
export const HISTORY_LIMIT = 30

/**
 * "[Customer sent a photo]" / "[Sent 2 photos]": the model cannot see files, but should know they were there.
 * Voice notes with a transcript are given as what was said.
 */
export function describeFiles(attachments: Attachment[], fromCustomer: boolean) {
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

type HistoryOptions = { since?: Date | null; limit?: number }

/** The latest customer-visible messages, oldest first. Notes and activity lines stay out. */
async function recentMessages(db: Db, conversationId: string, { since, limit = HISTORY_LIMIT }: HistoryOptions) {
  const rows = await db
    .select({ senderType: messages.senderType, content: messages.content, attachments: messages.attachments })
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, conversationId),
        eq(messages.isPrivate, false),
        ne(messages.senderType, 'system'),
        since ? gt(messages.createdAt, since) : undefined,
      ),
    )
    .orderBy(desc(messages.createdAt))
    .limit(limit)
  return rows
    .reverse()
    .map((m) => {
      const fromCustomer = m.senderType === 'contact'
      const content = [describeFiles(m.attachments, fromCustomer), m.content.trim()].filter(Boolean).join('\n')
      return { senderType: m.senderType, content }
    })
    .filter((m) => m.content)
}

/**
 * The latest part of the chat as the model sees it, oldest first. Notes and activity lines stay out.
 * `since` limits it to messages after that time.
 */
export async function chatHistory(db: Db, conversationId: string, options: HistoryOptions = {}): Promise<ChatTurn[]> {
  const rows = await recentMessages(db, conversationId, options)
  return rows.map((m) => ({ role: m.senderType === 'contact' ? 'user' : 'assistant', content: m.content }))
}

const SPEAKERS = { contact: 'Customer', user: 'Teammate', ai: 'AI' } as const

/** The chat as lines naming who wrote each message (customer, teammate or AI), for memory and summaries. */
export async function chatTranscript(db: Db, conversationId: string, options: HistoryOptions = {}) {
  const rows = await recentMessages(db, conversationId, options)
  return rows.map((m) => `${SPEAKERS[m.senderType as keyof typeof SPEAKERS] ?? 'Shop'}: ${m.content}`).join('\n')
}
