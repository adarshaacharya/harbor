import { type ChatTurn, generateReply } from '@omni/ai'
import { and, contactIdentities, conversations, type Db, desc, eq, gt, inboxes, messages, ne } from '@omni/db'
import { QUEUES, type SendMessageJob } from '@omni/shared'
import type { PgBoss } from 'pg-boss'
import type { Adapters } from './inbound.ts'

const HISTORY_LIMIT = 30

/** The latest part of the chat, oldest first. Notes and activity lines stay out. */
async function chatHistory(db: Db, conversationId: string): Promise<ChatTurn[]> {
  const rows = await db
    .select({ senderType: messages.senderType, content: messages.content })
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
    .filter((m) => m.content.trim())
    .map((m) => ({ role: m.senderType === 'contact' ? 'user' : 'assistant', content: m.content }))
}

async function hasNewerCustomerMessage(db: Db, conversationId: string, after: Date) {
  const [newer] = await db
    .select({ id: messages.id })
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, conversationId),
        eq(messages.senderType, 'contact'),
        gt(messages.createdAt, after),
      ),
    )
    .limit(1)
  return Boolean(newer)
}

/** Runs the AI agent for one inbound message and queues its reply. */
export async function processAiReply(db: Db, boss: PgBoss, conversationId: string, messageId: string) {
  const [conversation] = await db.select().from(conversations).where(eq(conversations.id, conversationId))
  const [inbound] = await db.select().from(messages).where(eq(messages.id, messageId))
  if (!conversation?.aiEnabled || !inbound) return

  // When the customer sends several messages in a row, only the job for the newest one answers them all.
  if (await hasNewerCustomerMessage(db, conversationId, inbound.createdAt)) return

  const history = await chatHistory(db, conversationId)
  if (history.at(-1)?.role !== 'user') return // someone already answered
  const { text } = await generateReply({ conversationId, contactId: conversation.contactId, history })

  // The agent may have handed over during the run; a handover reply is still sent to the customer.
  if (!text.trim()) return
  // The customer wrote again while the AI was thinking; that message's job answers everything.
  if (await hasNewerCustomerMessage(db, conversationId, inbound.createdAt)) return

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
