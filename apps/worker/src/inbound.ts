import type { ChannelAdapter, InboundMessage } from '@omni/channels'
import {
  and,
  contactIdentities,
  contacts,
  conversations,
  type Db,
  desc,
  eq,
  inboxes,
  messages,
  webhookEvents,
} from '@omni/db'
import { type AiReplyJob, type Channel, QUEUES, WINDOWED_CHANNELS } from '@omni/shared'
import type { PgBoss } from 'pg-boss'

const WINDOW_MS = 24 * 60 * 60 * 1000

export type Adapters = Partial<Record<Channel, ChannelAdapter>>

/** Turns one stored webhook event into contacts, conversations and messages, then queues AI replies. */
export async function processInboundEvent(db: Db, boss: PgBoss, adapters: Adapters, eventId: string) {
  const [event] = await db.select().from(webhookEvents).where(eq(webhookEvents.id, eventId))
  if (!event || event.processedAt) return

  const adapter = adapters[event.source]
  if (!adapter) throw new Error(`no adapter for ${event.source}`)
  for (const item of adapter.parseWebhook(event.payload)) {
    if (item.kind === 'status') {
      await db
        .update(messages)
        .set({ status: item.status, error: item.error ?? null })
        .where(eq(messages.externalId, item.externalId))
      continue
    }

    const stored = await storeInboundMessage(db, item)
    if (stored?.aiEnabled && item.text) {
      await boss.send(
        QUEUES.aiReply,
        { conversationId: stored.conversationId, messageId: stored.messageId } satisfies AiReplyJob,
        // A short wait lets a burst of customer messages land, so the AI answers them together.
        { retryLimit: 2, startAfter: 2 },
      )
    }
  }

  await db.update(webhookEvents).set({ processedAt: new Date() }).where(eq(webhookEvents.id, eventId))
}

async function storeInboundMessage(db: Db, m: InboundMessage) {
  return db.transaction(async (tx) => {
    // Inbox: auto-created the first time a message arrives for a channel account.
    const [inbox] = await tx
      .insert(inboxes)
      .values({ channel: m.channel, externalAccountId: m.accountId, name: m.accountLabel ?? m.accountId })
      .onConflictDoUpdate({
        target: [inboxes.channel, inboxes.externalAccountId],
        set: { updatedAt: new Date() },
      })
      .returning()
    if (!inbox) throw new Error('inbox upsert failed')

    // Contact: found through its channel identity, or created with one.
    const [identity] = await tx
      .select({ contactId: contactIdentities.contactId })
      .from(contactIdentities)
      .where(and(eq(contactIdentities.channel, m.channel), eq(contactIdentities.externalId, m.from)))
    let contactId = identity?.contactId
    if (!contactId) {
      const [contact] = await tx
        .insert(contacts)
        .values({ name: m.contactName ?? null, phone: m.channel === 'whatsapp' ? m.from : null })
        .returning({ id: contacts.id })
      if (!contact) throw new Error('contact insert failed')
      contactId = contact.id
      await tx.insert(contactIdentities).values({ contactId, channel: m.channel, externalId: m.from })
    }

    // Conversation: one thread per customer per inbox, like the chat apps customers use.
    // A resolved one is reopened (the AI picks it up again) instead of starting a new thread.
    const [latest] = await tx
      .select()
      .from(conversations)
      .where(and(eq(conversations.inboxId, inbox.id), eq(conversations.contactId, contactId)))
      .orderBy(desc(conversations.lastMessageAt))
      .limit(1)
    let conversation = latest
    if (!conversation) {
      conversation = (await tx.insert(conversations).values({ inboxId: inbox.id, contactId }).returning()).at(0)
    } else if (conversation.status === 'resolved') {
      conversation =
        (
          await tx
            .update(conversations)
            .set({ status: 'open', resolvedAt: null })
            .where(eq(conversations.id, conversation.id))
            .returning()
        ).at(0) ?? conversation
      await tx.insert(messages).values({
        conversationId: conversation.id,
        direction: 'outbound',
        senderType: 'system',
        content: 'Reopened by a new customer message',
        status: 'sent',
        createdAt: new Date(m.timestamp.getTime() - 1),
      })
    }
    if (!conversation) throw new Error('conversation insert failed')

    const [message] = await tx
      .insert(messages)
      .values({
        conversationId: conversation.id,
        direction: 'inbound',
        senderType: 'contact',
        content: m.text,
        attachments: m.media ? [{ type: m.type, mediaId: m.media.id, mimeType: m.media.mimeType }] : [],
        externalId: m.externalId,
        status: 'received',
        createdAt: m.timestamp,
      })
      .onConflictDoNothing()
      .returning({ id: messages.id })
    if (!message) return null // duplicate delivery from Meta

    await tx
      .update(conversations)
      .set({
        lastMessageAt: m.timestamp,
        windowExpiresAt: WINDOWED_CHANNELS.includes(m.channel) ? new Date(m.timestamp.getTime() + WINDOW_MS) : null,
      })
      .where(eq(conversations.id, conversation.id))

    return {
      conversationId: conversation.id,
      messageId: message.id,
      aiEnabled: inbox.aiEnabled && conversation.aiEnabled,
    }
  })
}
