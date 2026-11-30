import { and, desc, eq, gt, gte, ne, sql } from 'drizzle-orm'
import { sendAiMessage } from './approvals.ts'
import type { Db } from './index.ts'
import { aiActivity, artifactRuns, chatRatings, conversations, inboxes, messages, workspaceSettings } from './schema.ts'

type Queue = Parameters<typeof sendAiMessage>[1]

/** The question and its two answers; the ids come back as the tap. */
export const RATING_ASK = 'Was this helpful?'
const YES = { id: 'rate:yes', label: 'Yes' }
const NO = { id: 'rate:no', label: 'No' }
/** Asked at most once a chat in this long. */
const ONCE_IN_DAYS = 14

/**
 * "Was this helpful?" (Manifest's "rated positively" numbers), asked once when a chat the AI handled alone goes quiet:
 * the AI answered last, nobody was handed the chat, no card or code is waiting, and it wasn't asked in two weeks.
 * Not on email, and not when the shop turned it off. Sent as two choices to tap.
 */
export async function askRating(db: Db, queue: Queue, conversationId: string) {
  const [shop] = await db.select({ ask: workspaceSettings.askRating }).from(workspaceSettings)
  if (shop && !shop.ask) return false
  const [chat] = await db
    .select({ aiEnabled: conversations.aiEnabled, status: conversations.status, channel: inboxes.channel })
    .from(conversations)
    .innerJoin(inboxes, eq(inboxes.id, conversations.inboxId))
    .where(eq(conversations.id, conversationId))
  if (!chat?.aiEnabled || chat.channel === 'email') return false
  const [last] = await db
    .select({ senderType: messages.senderType, createdAt: messages.createdAt })
    .from(messages)
    .where(and(eq(messages.conversationId, conversationId), sql`${messages.senderType} in ('contact', 'ai', 'user')`))
    .orderBy(desc(messages.createdAt))
    .limit(1)
  // The AI answered last, within the day (WhatsApp's window is still open).
  if (last?.senderType !== 'ai' || last.createdAt < new Date(Date.now() - 20 * 3_600_000)) return false
  const since = new Date(Date.now() - ONCE_IN_DAYS * 86_400_000)
  const [asked, handed, card] = await Promise.all([
    db
      .select({ id: messages.id })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          gt(messages.createdAt, since),
          sql`${messages.choices} @> ${JSON.stringify([YES])}::jsonb`,
        ),
      )
      .limit(1),
    db
      .select({ id: aiActivity.id })
      .from(aiActivity)
      .where(
        and(
          eq(aiActivity.conversationId, conversationId),
          eq(aiActivity.kind, 'handed_over'),
          gt(aiActivity.createdAt, new Date(Date.now() - 3 * 86_400_000)),
        ),
      )
      .limit(1),
    db
      .select({ id: artifactRuns.id })
      .from(artifactRuns)
      .where(and(eq(artifactRuns.conversationId, conversationId), eq(artifactRuns.status, 'open')))
      .limit(1),
  ])
  if (asked.length || handed.length || card.length) return false
  await sendAiMessage(db, queue, { conversationId, text: RATING_ASK, choices: [YES, NO] })
  return true
}

/**
 * A customer's answer to "Was this helpful?": the tap (or "yes"/"no" typed) right after the question, within two
 * days, recorded once with a line for the team. True when it was one, so no AI reply follows it.
 */
export async function recordRating(
  db: Db,
  input: { conversationId: string; contactId: string; text: string; replyId?: string | null },
) {
  const helpful =
    input.replyId === YES.id || /^\s*(yes|yeah|yep|y|👍)\s*[.!]?\s*$/i.test(input.text)
      ? true
      : input.replyId === NO.id || /^\s*(no|nope|n|👎)\s*[.!]?\s*$/i.test(input.text)
        ? false
        : null
  if (helpful === null) return false
  const [ask] = await db
    .select({ id: messages.id, createdAt: messages.createdAt })
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, input.conversationId),
        gte(messages.createdAt, new Date(Date.now() - 2 * 86_400_000)),
        sql`${messages.choices} @> ${JSON.stringify([YES])}::jsonb`,
      ),
    )
    .orderBy(desc(messages.createdAt))
    .limit(1)
  if (!ask) return false
  // Only the first message after the question counts, and only once.
  const [between] = await db
    .select({ id: messages.id })
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, input.conversationId),
        // Postgres keeps microseconds a JS date drops: leave the question itself out by id.
        gte(messages.createdAt, ask.createdAt),
        ne(messages.id, ask.id),
        sql`${messages.senderType} in ('ai', 'user')`,
      ),
    )
    .limit(1)
  const [rated] = await db
    .select({ id: chatRatings.id })
    .from(chatRatings)
    .where(and(eq(chatRatings.conversationId, input.conversationId), gt(chatRatings.createdAt, ask.createdAt)))
    .limit(1)
  if (between || rated) return false
  await db.insert(chatRatings).values({ conversationId: input.conversationId, contactId: input.contactId, helpful })
  await db.insert(messages).values({
    conversationId: input.conversationId,
    direction: 'outbound',
    senderType: 'system',
    content: helpful ? 'Rated the AI’s help: helpful' : 'Rated the AI’s help: not helpful',
    status: 'sent',
  })
  return true
}

/** "Was this helpful?" answers in the last 30 days; null until anyone answered. */
export async function ratingsLately(db: Db) {
  const [row] = await db
    .select({
      total: sql<number>`count(*)::int`,
      helpful: sql<number>`(count(*) filter (where ${chatRatings.helpful}))::int`,
    })
    .from(chatRatings)
    .where(gt(chatRatings.createdAt, new Date(Date.now() - 30 * 86_400_000)))
  return row?.total ? { helpful: row.helpful, total: row.total } : null
}
