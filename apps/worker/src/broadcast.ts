import {
  and,
  audienceContacts,
  broadcastRecipients,
  broadcasts,
  conversations,
  type Db,
  desc,
  eq,
  messages,
  overSendingCap,
} from '@omni/db'
import { broadcastValue, QUEUES, renderTemplate, type SendMessageJob } from '@omni/shared'
import type { PgBoss } from 'pg-boss'

/**
 * Sends a broadcast: picks the audience now (so a scheduled one reaches whoever matches at send time),
 * then adds the template to each customer's chat and queues it like any other message.
 * Safe to rerun: customers already done are skipped.
 */
export async function processBroadcast(db: Db, boss: PgBoss, broadcastId: string) {
  const [broadcast] = await db.select().from(broadcasts).where(eq(broadcasts.id, broadcastId))
  if (!broadcast || (broadcast.status !== 'scheduled' && broadcast.status !== 'sending')) return
  await db.update(broadcasts).set({ status: 'sending' }).where(eq(broadcasts.id, broadcastId))

  const audience = await audienceContacts(db, broadcast.audience)
  for (const [i, contact] of audience.entries()) {
    // Checked now and then, so cancelling stops a large broadcast part-way.
    if (i % 50 === 49) {
      const [current] = await db
        .select({ status: broadcasts.status })
        .from(broadcasts)
        .where(eq(broadcasts.id, broadcastId))
      if (current?.status === 'cancelled') return
    }

    const [recipient] = await db
      .insert(broadcastRecipients)
      .values({ broadcastId, contactId: contact.id })
      .onConflictDoNothing()
      .returning({ id: broadcastRecipients.id })
    if (!recipient) continue // already sent in an earlier run
    // The shop's weekly cap on messages it starts to one customer.
    if (await overSendingCap(db, contact.id)) {
      await db
        .update(broadcastRecipients)
        .set({ skipped: 'Heard from you enough this week' })
        .where(eq(broadcastRecipients.id, recipient.id))
      continue
    }

    const conversationId = await conversationFor(db, broadcast.inboxId, contact.id)
    const params = {
      header: broadcast.variables.header.map((v) => broadcastValue(v, contact.name)),
      body: broadcast.variables.body.map((v) => broadcastValue(v, contact.name)),
    }
    const [message] = await db
      .insert(messages)
      .values({
        conversationId,
        direction: 'outbound',
        senderType: 'user',
        senderUserId: broadcast.createdByUserId,
        content: renderTemplate(broadcast.template.components, params),
        template: { name: broadcast.template.name, language: broadcast.template.language, params },
        status: 'pending',
      })
      .returning({ id: messages.id })
    if (!message) continue
    await db.update(broadcastRecipients).set({ messageId: message.id }).where(eq(broadcastRecipients.id, recipient.id))
    await boss.send(QUEUES.sendMessage, { messageId: message.id } satisfies SendMessageJob, { retryLimit: 3 })
  }

  await db
    .update(broadcasts)
    .set({ status: 'sent', completedAt: new Date() })
    .where(and(eq(broadcasts.id, broadcastId), eq(broadcasts.status, 'sending')))
}

/**
 * The customer's chat on this number. A broadcast to someone who never wrote starts a resolved chat,
 * so the inbox is not flooded; their reply reopens it and the AI picks it up.
 */
async function conversationFor(db: Db, inboxId: string, contactId: string) {
  const [existing] = await db
    .select({ id: conversations.id })
    .from(conversations)
    .where(and(eq(conversations.inboxId, inboxId), eq(conversations.contactId, contactId)))
    .orderBy(desc(conversations.lastMessageAt))
    .limit(1)
  if (existing) return existing.id
  const now = new Date()
  const [created] = await db
    .insert(conversations)
    .values({ inboxId, contactId, status: 'resolved', resolvedAt: now, lastMessageAt: now })
    .returning({ id: conversations.id })
  if (!created) throw new Error('conversation insert failed')
  return created.id
}
