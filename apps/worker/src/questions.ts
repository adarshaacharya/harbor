import { chatHistory, generateReply } from '@omni/ai'
import { conversations, type Db, eq, inboxes, messages, notifyTeam, ownerQuestions } from '@omni/db'
import { QUEUES, type SendMessageJob, WINDOWED_CHANNELS } from '@omni/shared'
import type { PgBoss } from 'pg-boss'

/** A teammate answered the AI's question: the AI passes it on to the customer, in their language. */
export async function relayOwnerAnswer(db: Db, boss: PgBoss, questionId: string) {
  const [row] = await db
    .select({ question: ownerQuestions, conversation: conversations, channel: inboxes.channel })
    .from(ownerQuestions)
    .innerJoin(conversations, eq(conversations.id, ownerQuestions.conversationId))
    .innerJoin(inboxes, eq(inboxes.id, conversations.inboxId))
    .where(eq(ownerQuestions.id, questionId))
  const answer = row?.question.answer
  if (!row || !answer) return
  const { question, conversation, channel } = row
  const closed =
    WINDOWED_CHANNELS.includes(channel) && conversation.windowExpiresAt && conversation.windowExpiresAt < new Date()
  if (closed) {
    await notifyTeam(db, {
      kind: 'question',
      conversationId: conversation.id,
      actorType: 'ai',
      body: `Meta’s 24-hour window closed, so the AI cannot pass on your answer. Send it with a template: “${answer}”`,
    })
    return
  }
  const history = [
    ...(await chatHistory(db, conversation.id)),
    { role: 'user' as const, content: '[The team answered your question. Pass it on to the customer.]' },
  ]
  const result = await generateReply({
    conversationId: conversation.id,
    contactId: conversation.contactId,
    channel,
    history,
    ownerAnswer: { question: question.question, answer },
  })
  const text = result.text.trim()
  if (!text) return
  const [sent] = await db
    .insert(messages)
    .values({
      conversationId: conversation.id,
      direction: 'outbound',
      senderType: 'ai',
      content: text,
      attachments: result.photos.map((url) => ({ type: 'image', url })),
      status: 'pending',
      aiTraceId: result.traceId ?? null,
    })
    .returning({ id: messages.id })
  if (!sent) return
  await db.update(conversations).set({ lastMessageAt: new Date() }).where(eq(conversations.id, conversation.id))
  await boss.send(QUEUES.sendMessage, { messageId: sent.id } satisfies SendMessageJob, { retryLimit: 3 })
}
