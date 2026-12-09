import {
  and,
  audienceContacts,
  broadcastRecipients,
  broadcasts,
  conversations,
  type Db,
  desc,
  eq,
  inboxes,
  messages,
  overSendingCap,
  sql,
} from '@harbor/db'
import {
  type BroadcastJob,
  broadcastValue,
  QUEUES,
  renderTemplate,
  type SendMessageJob,
  type WhatsAppHealth,
} from '@harbor/shared'
import type { PgBoss } from 'pg-boss'

/**
 * Sends a broadcast: picks the audience now (so a scheduled one reaches whoever matches at send time),
 * then adds the template to each customer's chat and queues it like any other message.
 * Safe to rerun: customers already done are skipped.
 *
 * Meta lets a WhatsApp number start chats with only so many customers a day (its messaging limit). Past it, sends
 * fail and the number's standing drops, so the broadcast stops at the limit and goes on an hour later, until the
 * last 24 hours leave room again.
 */
export async function processBroadcast(db: Db, boss: PgBoss, broadcastId: string) {
  const [broadcast] = await db.select().from(broadcasts).where(eq(broadcasts.id, broadcastId))
  if (!broadcast || (broadcast.status !== 'scheduled' && broadcast.status !== 'sending')) return
  await db.update(broadcasts).set({ status: 'sending', waitingUntil: null }).where(eq(broadcasts.id, broadcastId))

  const limit = await dailyLimit(db, broadcast.inboxId)
  const started = limit ? await startedToday(db, broadcast.inboxId) : new Set<string>()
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

    if (limit && started.size >= limit && !started.has(contact.id)) {
      const already = await db
        .select({ id: broadcastRecipients.id })
        .from(broadcastRecipients)
        .where(and(eq(broadcastRecipients.broadcastId, broadcastId), eq(broadcastRecipients.contactId, contact.id)))
      if (!already.length) {
        const waitingUntil = new Date(Date.now() + LIMIT_RETRY_SECONDS * 1000)
        await db.update(broadcasts).set({ waitingUntil }).where(eq(broadcasts.id, broadcastId))
        await boss.send(QUEUES.broadcast, { broadcastId } satisfies BroadcastJob, {
          startAfter: LIMIT_RETRY_SECONDS,
          singletonKey: `broadcast-wait:${broadcastId}`,
        })
        return
      }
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
    started.add(contact.id)
    await db.update(broadcastRecipients).set({ messageId: message.id }).where(eq(broadcastRecipients.id, recipient.id))
    await boss.send(QUEUES.sendMessage, { messageId: message.id } satisfies SendMessageJob, { retryLimit: 3 })
  }

  await db
    .update(broadcasts)
    .set({ status: 'sent', completedAt: new Date() })
    .where(and(eq(broadcasts.id, broadcastId), eq(broadcasts.status, 'sending')))
}

/** How long a broadcast at the daily limit waits before trying again. */
const LIMIT_RETRY_SECONDS = 3600

/** The number's daily limit on new chats, from its last health reading; null when unlimited, unknown or not WhatsApp. */
async function dailyLimit(db: Db, inboxId: string) {
  const [inbox] = await db
    .select({ channel: inboxes.channel, config: inboxes.config })
    .from(inboxes)
    .where(eq(inboxes.id, inboxId))
  if (inbox?.channel !== 'whatsapp') return null
  return (inbox.config as { health?: WhatsAppHealth }).health?.dailyLimit ?? null
}

/** Customers this number sent a template to in the last 24 hours: the chats it started, as Meta counts them. */
async function startedToday(db: Db, inboxId: string) {
  const { rows } = await db.execute<{ contact_id: string }>(sql`
    select distinct c.contact_id from messages m join conversations c on c.id = m.conversation_id
    where c.inbox_id = ${inboxId} and m.direction = 'outbound' and m.template is not null
      and m.status <> 'failed' and m.created_at > now() - interval '24 hours'`)
  return new Set(rows.map((r) => r.contact_id))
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
