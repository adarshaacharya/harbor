import { handOver } from '@harbor/ai'
import {
  and,
  approvals,
  type Db,
  eq,
  inShop,
  lt,
  messages,
  ne,
  notifications,
  notifyUsers,
  organizations,
  sql,
} from '@harbor/db'
import { log } from '@harbor/log'
import { ASK_EXPIRY_MS } from '@harbor/shared'

const CHECK_MS = 5 * 60_000
/** An owner card still waiting this long reminds the teammate who asked (on their phone, Telegram, email). */
const REMIND_AFTER_MS = 3 * 60_000

/** How long each kind waited, as the hand-over note says it. */
const waited = (ms: number) =>
  ms >= 48 * 60 * 60_000 ? `${Math.round(ms / (24 * 60 * 60_000))} days` : `${Math.round(ms / (60 * 60_000))} hours`

/**
 * Refuses every ask whose deadline passed, like Hermes and OpenClaw do: nothing goes ahead without an answer.
 * A draft is dropped with a note; anything else in a customer chat hands the chat to the team, since the customer
 * is still waiting. Owner-side cards just expire here; their paused runs are told elsewhere.
 */
async function expireShop(db: Db) {
  const expired = await db
    .update(approvals)
    .set({ status: 'expired', decidedAt: new Date() })
    .where(and(eq(approvals.status, 'pending'), lt(approvals.expiresAt, new Date())))
    .returning({ kind: approvals.kind, conversationId: approvals.conversationId, summary: approvals.summary })
  for (const a of expired) {
    if (!a.conversationId) continue
    if (a.kind === 'reply' || a.kind === 'nudge') {
      await db.insert(messages).values({
        conversationId: a.conversationId,
        direction: 'outbound',
        senderType: 'system',
        content: `A ${a.kind === 'reply' ? 'reply' : 'follow-up'} draft waited a day without approval and was dropped.`,
        status: 'sent',
      })
      continue
    }
    await handOver(
      db,
      a.conversationId,
      'approval-expired',
      `Nobody approved this in ${waited(ASK_EXPIRY_MS[a.kind])}, so it was cancelled: ${a.summary}. Please reply to the customer.`,
    )
  }
}

/**
 * Reminds the teammate who asked about an owner card still waiting after a few minutes: once per card (the bell item
 * points at the ask), through the bell's usual push, Telegram (with Approve and Decline) and email.
 */
async function remindShop(db: Db) {
  const waiting = await db
    .select({
      id: approvals.id,
      userId: approvals.requestedByUserId,
      summary: approvals.summary,
      payload: approvals.payload,
    })
    .from(approvals)
    .where(
      and(
        eq(approvals.status, 'pending'),
        ne(approvals.source, 'chat'),
        lt(approvals.createdAt, new Date(Date.now() - REMIND_AFTER_MS)),
        sql`not exists (select 1 from ${notifications} n where n.approval_id = ${approvals.id})`,
      ),
    )
  for (const ask of waiting) {
    if (!ask.userId) continue
    const chat = typeof ask.payload.chat === 'string' ? ask.payload.chat : undefined
    await notifyUsers(db, [ask.userId], {
      kind: 'approval',
      approvalId: ask.id,
      chatId: chat,
      actorType: 'ai',
      body: ask.summary,
    })
  }
}

export async function runApprovalExpiry(db: Db) {
  for (const shop of await db.select({ id: organizations.id }).from(organizations)) {
    await inShop(shop.id, async () => {
      await expireShop(db)
      await remindShop(db)
    }).catch((err) => log.error('[approval-expiry] failed', { shopId: shop.id, error: err }))
  }
}

export function startApprovalExpiry(db: Db) {
  const timer = setInterval(() => {
    runApprovalExpiry(db).catch((err) => log.error('[approval-expiry] run failed', err))
  }, CHECK_MS)
  return () => clearInterval(timer)
}
