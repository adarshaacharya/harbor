import { and, eq } from 'drizzle-orm'
import type { Db } from './index.ts'
import { notifyTeam } from './notifications.ts'
import type { Actor } from './orders.ts'
import { messages, ownerQuestions } from './schema.ts'

/** The AI asks the team; everyone gets a bell item (and a Telegram message when linked). */
export async function askOwner(db: Db, conversationId: string, question: string) {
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
  const [row] = await db.insert(ownerQuestions).values({ conversationId, question }).returning()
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
