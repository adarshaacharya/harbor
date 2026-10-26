import { chatHistory, generateReply } from '@omni/ai'
import {
  and,
  asc,
  conversations,
  type Db,
  desc,
  eq,
  followUps,
  getAiSettingsCached,
  inboxes,
  inShop,
  lte,
  messages,
} from '@omni/db'
import { QUEUES, type SendMessageJob } from '@omni/shared'
import type { PgBoss } from 'pg-boss'

const CHECK_MS = 60_000

type FollowUp = typeof followUps.$inferSelect

/** Why a due nudge should not go out, or undefined when it should. */
async function skipReason(db: Db, f: FollowUp) {
  const [row] = await db
    .select({ conversation: conversations, inbox: inboxes })
    .from(conversations)
    .innerJoin(inboxes, eq(inboxes.id, conversations.inboxId))
    .where(eq(conversations.id, f.conversationId))
  if (!row) return 'Chat was deleted'
  const { conversation, inbox } = row
  if (conversation.status === 'resolved') return 'Chat was resolved'
  if (!conversation.aiEnabled || !inbox.aiEnabled || !(await getAiSettingsCached(db)).enabled)
    return 'AI is off for this chat'
  if (conversation.windowExpiresAt && conversation.windowExpiresAt < new Date()) return 'Messaging window closed'
  const [lastInbound] = await db
    .select({ at: messages.createdAt })
    .from(messages)
    .where(and(eq(messages.conversationId, f.conversationId), eq(messages.direction, 'inbound')))
    .orderBy(desc(messages.createdAt))
    .limit(1)
  if (lastInbound && lastInbound.at > f.createdAt) return 'Customer replied'
  return undefined
}

async function send(db: Db, boss: PgBoss, f: FollowUp) {
  const reason = await skipReason(db, f)
  if (reason) {
    await db.update(followUps).set({ status: 'skipped', note: reason }).where(eq(followUps.id, f.id))
    return
  }
  const [conversation] = await db.select().from(conversations).where(eq(conversations.id, f.conversationId))
  const [inbox] = conversation
    ? await db.select({ channel: inboxes.channel }).from(inboxes).where(eq(inboxes.id, conversation.inboxId))
    : []
  if (!conversation) return
  // The model answers a user turn, so the silence itself is written as one.
  const history = [
    ...(await chatHistory(db, f.conversationId)),
    {
      role: 'user' as const,
      content: '[No reply from the customer since your last message. Time for your planned follow-up.]',
    },
  ]
  const { text, traceId } = await generateReply({
    conversationId: f.conversationId,
    contactId: conversation.contactId,
    channel: inbox?.channel,
    history,
    followUp: f.reason,
  })
  if (!text.trim() || /^skip\.?$/i.test(text.trim())) {
    await db
      .update(followUps)
      .set({ status: 'skipped', note: 'The AI decided a nudge no longer fit' })
      .where(eq(followUps.id, f.id))
    return
  }
  const [nudge] = await db
    .insert(messages)
    .values({
      conversationId: f.conversationId,
      direction: 'outbound',
      senderType: 'ai',
      content: text,
      status: 'pending',
      aiTraceId: traceId ?? null,
    })
    .returning({ id: messages.id })
  if (!nudge) return
  await db.update(conversations).set({ lastMessageAt: new Date() }).where(eq(conversations.id, f.conversationId))
  await boss.send(QUEUES.sendMessage, { messageId: nudge.id } satisfies SendMessageJob, { retryLimit: 3 })
}

/**
 * Sends follow-ups that are due. Each is claimed by switching it to "sent" first, so two workers never
 * send the same nudge; a skip then records why instead.
 */
export async function runDue(db: Db, boss: PgBoss) {
  const due = await db
    .select()
    .from(followUps)
    .where(and(eq(followUps.status, 'scheduled'), lte(followUps.dueAt, new Date())))
    .orderBy(asc(followUps.dueAt))
    .limit(20)
  for (const f of due) {
    const [claimed] = await db
      .update(followUps)
      .set({ status: 'sent' })
      .where(and(eq(followUps.id, f.id), eq(followUps.status, 'scheduled')))
      .returning()
    if (!claimed) continue
    try {
      await inShop(claimed.shopId, () => send(db, boss, claimed))
    } catch (err) {
      const note = err instanceof Error ? err.message.slice(0, 200) : 'failed'
      console.error('[follow-up]', note)
      await db.update(followUps).set({ status: 'skipped', note }).where(eq(followUps.id, f.id))
    }
  }
}

export function startFollowUps(db: Db, boss: PgBoss) {
  let running = false
  const timer = setInterval(async () => {
    if (running) return
    running = true
    await runDue(db, boss).catch((err) => console.error('[follow-up] run failed', err))
    running = false
  }, CHECK_MS)
  return () => clearInterval(timer)
}
