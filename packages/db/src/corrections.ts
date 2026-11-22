import { and, desc, eq, lt } from 'drizzle-orm'
import { rebuildChunks } from './ai.ts'
import type { Db } from './index.ts'
import { knowledgeSources, messages } from './schema.ts'

/** The knowledge entry every correction is added to, so the owner finds and edits them in one place. */
export const CORRECTIONS_TITLE = 'Answers you corrected'

/** How much of the customer's question a correction keeps as its heading. */
const QUESTION_CHARS = 160

export class CorrectionError extends Error {}

/**
 * A teammate's better answer to one of the AI's replies (Bik's and Manifest's "Correct response"): added to the
 * shop's knowledge under the customer's question, so the AI answers that way next time, and noted privately in the
 * chat. Returns the reply's trace, for the caller to record the feedback on.
 */
export async function saveCorrection(db: Db, input: { messageId: string; text: string; userId: string }) {
  const [reply] = await db.select().from(messages).where(eq(messages.id, input.messageId))
  if (!reply || reply.senderType !== 'ai' || reply.direction !== 'outbound') {
    throw new CorrectionError('Only the AI’s replies can be corrected')
  }
  // The customer's message it answered: the last one before it.
  const [asked] = await db
    .select({ content: messages.content })
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, reply.conversationId),
        eq(messages.direction, 'inbound'),
        lt(messages.createdAt, reply.createdAt),
      ),
    )
    .orderBy(desc(messages.createdAt))
    .limit(1)
  const question = (asked?.content.trim() || 'A customer asked').slice(0, QUESTION_CHARS)
  const entry = `## ${question}\n${input.text.trim()}`

  const [existing] = await db.select().from(knowledgeSources).where(eq(knowledgeSources.title, CORRECTIONS_TITLE))
  const content = existing ? `${existing.content.trim()}\n\n${entry}` : entry
  const [source] = existing
    ? await db.update(knowledgeSources).set({ content }).where(eq(knowledgeSources.id, existing.id)).returning()
    : await db
        .insert(knowledgeSources)
        .values({ kind: 'text', title: CORRECTIONS_TITLE, content, createdByUserId: input.userId })
        .returning()
  if (!source) throw new Error('correction not saved')
  await rebuildChunks(db, source.id, content, source.title)

  await db.insert(messages).values({
    conversationId: reply.conversationId,
    direction: 'outbound',
    senderType: 'user',
    senderUserId: input.userId,
    isPrivate: true,
    status: 'sent',
    content: `Corrected the AI’s reply. Next time: ${input.text.trim()}`,
  })
  return { traceId: reply.aiTraceId, knowledgeId: source.id }
}
