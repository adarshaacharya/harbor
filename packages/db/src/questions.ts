import { and, eq, isNotNull } from 'drizzle-orm'
import { type Queue, sendAiMessage } from './approvals.ts'
import type { Db } from './index.ts'
import { notifyTeam } from './notifications.ts'
import type { Actor } from './orders.ts'
import { messages, ownerQuestions } from './schema.ts'

/** The AI asks the team; everyone gets a bell item (and a Telegram message when linked). */
export async function askOwner(db: Db, conversationId: string, question: string, draft?: string) {
  const [open] = await db
    .select({ id: ownerQuestions.id })
    .from(ownerQuestions)
    .where(
      and(
        eq(ownerQuestions.conversationId, conversationId),
        eq(ownerQuestions.status, 'pending'),
        eq(ownerQuestions.question, question),
      ),
    )
  if (open) return open
  const [row] = await db
    .insert(ownerQuestions)
    .values({ conversationId, question, draft: draft?.trim() || null })
    .returning()
  if (!row) throw new Error('question insert failed')
  await notifyTeam(db, { kind: 'question', conversationId, actorType: 'ai', body: question })
  return row
}

/**
 * Records a teammate's answer as a team note in the chat. Returns the question when this answer was the
 * one that counted (a second answer to the same question is ignored); the caller then queues the relay.
 */
export async function answerQuestion(db: Db, questionId: string, answer: string, actor: Actor) {
  const [row] = await db
    .update(ownerQuestions)
    .set({ status: 'answered', answer, answeredByUserId: actor.id, answeredAt: new Date() })
    .where(and(eq(ownerQuestions.id, questionId), eq(ownerQuestions.status, 'pending')))
    .returning()
  if (!row) return undefined
  await db.insert(messages).values({
    conversationId: row.conversationId,
    direction: 'outbound',
    senderType: 'user',
    senderUserId: actor.id,
    isPrivate: true,
    content: `Answer to the AI’s question “${row.question}”: ${answer}`,
    status: 'sent',
  })
  return row
}

/**
 * Sends the AI's own draft for a question as it is (the team agrees with it), as the AI's reply, and closes the
 * question. Returns false when there is no draft or someone already answered.
 */
export async function sendQuestionDraft(db: Db, queue: Queue, questionId: string, actor: Actor) {
  const [row] = await db
    .update(ownerQuestions)
    .set({ status: 'answered', answer: 'Sent the AI’s reply', answeredByUserId: actor.id, answeredAt: new Date() })
    .where(
      and(eq(ownerQuestions.id, questionId), eq(ownerQuestions.status, 'pending'), isNotNull(ownerQuestions.draft)),
    )
    .returning()
  if (!row?.draft) return false
  await sendAiMessage(db, queue, { conversationId: row.conversationId, text: row.draft })
  return true
}
