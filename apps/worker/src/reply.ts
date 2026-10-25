import { generateReply } from '@omni/ai'
import { and, contactIdentities, conversations, type Db, eq, inboxes, messages } from '@omni/db'
import { QUEUES, type SendMessageJob } from '@omni/shared'
import type { PgBoss } from 'pg-boss'
import type { Adapters } from './inbound.ts'

/** Runs the AI agent for one inbound message and queues its reply. */
export async function processAiReply(db: Db, boss: PgBoss, conversationId: string, messageId: string) {
  const [conversation] = await db.select().from(conversations).where(eq(conversations.id, conversationId))
  const [inbound] = await db.select().from(messages).where(eq(messages.id, messageId))
  if (!conversation?.aiEnabled || !inbound) return

  const { text } = await generateReply({
    conversationId,
    contactId: conversation.contactId,
    text: inbound.content,
  })

  // The agent may have handed over during the run; a handover reply is still sent to the customer.
  if (!text.trim()) return

  const [reply] = await db
    .insert(messages)
    .values({ conversationId, direction: 'outbound', senderType: 'ai', content: text, status: 'pending' })
    .returning({ id: messages.id })
  if (!reply) return

  await db.update(conversations).set({ lastMessageAt: new Date() }).where(eq(conversations.id, conversationId))
  await boss.send(QUEUES.sendMessage, { messageId: reply.id } satisfies SendMessageJob, { retryLimit: 3 })
}

/** Delivers one pending outbound message through its channel. */
export async function processSend(db: Db, adapters: Adapters, messageId: string) {
  const [row] = await db
    .select({ message: messages, inbox: inboxes, conversation: conversations })
    .from(messages)
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .innerJoin(inboxes, eq(inboxes.id, conversations.inboxId))
    .where(eq(messages.id, messageId))
  if (row?.message.status !== 'pending') return

  const [identity] = await db
    .select({ externalId: contactIdentities.externalId })
    .from(contactIdentities)
    .where(
      and(
        eq(contactIdentities.contactId, row.conversation.contactId),
        eq(contactIdentities.channel, row.inbox.channel),
      ),
    )
  if (!identity) throw new Error(`no ${row.inbox.channel} identity for contact ${row.conversation.contactId}`)

  // Free-form messages are only allowed inside the 24-hour window; templates come later.
  const adapter = adapters[row.inbox.channel]
  if (!adapter) throw new Error(`no adapter for ${row.inbox.channel}`)

  if (row.conversation.windowExpiresAt && row.conversation.windowExpiresAt < new Date()) {
    await db
      .update(messages)
      .set({ status: 'failed', error: '24-hour window closed; a template message is required' })
      .where(eq(messages.id, messageId))
    return
  }

  try {
    const { externalId } = await adapter.sendText({
      accountId: row.inbox.externalAccountId,
      to: identity.externalId,
      text: row.message.content,
    })
    await db.update(messages).set({ status: 'sent', externalId, error: null }).where(eq(messages.id, messageId))
  } catch (err) {
    await db
      .update(messages)
      .set({ error: err instanceof Error ? err.message : String(err) })
      .where(eq(messages.id, messageId))
    throw err // let pg-boss retry
  }
}
