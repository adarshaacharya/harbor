import { generateReply } from '@harbor/ai'
import { conversations, type Db, deliverAiMessage, eq, inboxes, notifyTeam, ownerQuestions, returns } from '@harbor/db'
import { type ReturnJob, WINDOWED_CHANNELS } from '@harbor/shared'
import type { PgBoss } from 'pg-boss'

/** A teammate answered the AI's question: the AI passes it on to the customer, in their language. */
export async function relayOwnerAnswer(db: Db, boss: PgBoss, questionId: string) {
  const [row] = await db.select().from(ownerQuestions).where(eq(ownerQuestions.id, questionId))
  if (!row?.answer) return
  // With a draft, the team's answer is what to change in it: the AI writes it again from both.
  await relayToCustomer(db, boss, row.conversationId, {
    question: row.draft ? `${row.question}\nYour draft reply was: ${row.draft}` : row.question,
    answer: row.answer,
    note: row.draft
      ? '[The team answered your question about your draft. Write the reply again with their answer.]'
      : '[The team answered your question. Pass it on to the customer.]',
    runKey: `answer:${questionId}`,
  })
}

/** A teammate moved a return on (accepted, declined, got it back): the AI tells the customer what happens next. */
export async function relayReturnUpdate(db: Db, boss: PgBoss, job: ReturnJob) {
  const [row] = await db
    .select({ conversationId: returns.conversationId, aiEnabled: conversations.aiEnabled })
    .from(returns)
    .innerJoin(conversations, eq(conversations.id, returns.conversationId))
    .where(eq(returns.id, job.returnId))
  // A teammate has the chat: they tell the customer, not the AI.
  if (!row?.aiEnabled) return
  await relayToCustomer(db, boss, row.conversationId, {
    question: job.question,
    answer: job.update,
    note: '[The team moved the customer’s return on. Tell the customer what happens next.]',
    runKey: `return:${job.returnId}:${job.update}`,
  })
}

/**
 * The Sales agent writes the customer a message about what the team decided, from the chat and the shop's rules. On
 * WhatsApp, Instagram and Messenger after 24 hours of silence it can't, so the team is told instead.
 */
async function relayToCustomer(
  db: Db,
  boss: PgBoss,
  conversationId: string,
  update: { question: string; answer: string; note: string; runKey: string },
) {
  const [row] = await db
    .select({ conversation: conversations, channel: inboxes.channel })
    .from(conversations)
    .innerJoin(inboxes, eq(inboxes.id, conversations.inboxId))
    .where(eq(conversations.id, conversationId))
  if (!row) return
  const { conversation, channel } = row
  const closed =
    WINDOWED_CHANNELS.includes(channel) && conversation.windowExpiresAt && conversation.windowExpiresAt < new Date()
  if (closed) {
    await notifyTeam(db, {
      kind: 'question',
      conversationId: conversation.id,
      actorType: 'ai',
      body: `Meta’s 24-hour window closed, so the AI cannot tell the customer. Send it with a template: “${update.answer}”`,
    })
    return
  }
  const result = await generateReply({
    conversationId: conversation.id,
    contactId: conversation.contactId,
    channel,
    note: update.note,
    ownerAnswer: { question: update.question, answer: update.answer },
    runKey: update.runKey,
  })
  const text = result.text.trim()
  if (!text) return
  await deliverAiMessage(db, boss, {
    kind: 'reply',
    conversationId: conversation.id,
    text,
    photos: result.photos,
    cards: result.cards,
    traceId: result.traceId,
    memoryMessageId: result.memoryMessageId,
  })
}
