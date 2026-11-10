import { handOver } from '@omni/ai'
import { and, approvals, type Db, eq, inArray, inShop, lt, messages, organizations } from '@omni/db'
import { log } from '@omni/log'

const CHECK_MS = 5 * 60_000
/** A payment link or action nobody approved in this long is refused, and the chat goes to the team. */
const ACTION_TTL_MS = 2 * 60 * 60_000
/** A follow-up draft older than this is out of date: it is dropped rather than sent late. */
const NUDGE_TTL_MS = 24 * 60 * 60_000

/** Refuses what waited too long, like Hermes and OpenClaw do: nothing goes ahead without an answer. */
async function expireShop(db: Db) {
  const now = Date.now()
  const actions = await db
    .update(approvals)
    .set({ status: 'expired', decidedAt: new Date() })
    .where(
      and(
        eq(approvals.status, 'pending'),
        inArray(approvals.kind, ['payment_link', 'custom_action']),
        lt(approvals.createdAt, new Date(now - ACTION_TTL_MS)),
      ),
    )
    .returning({ conversationId: approvals.conversationId, summary: approvals.summary })
  for (const a of actions) {
    await handOver(
      db,
      a.conversationId,
      'approval-expired',
      `Nobody approved this in 2 hours, so it was cancelled: ${a.summary}. Please reply to the customer.`,
    )
  }
  const nudges = await db
    .update(approvals)
    .set({ status: 'expired', decidedAt: new Date() })
    .where(
      and(
        eq(approvals.status, 'pending'),
        eq(approvals.kind, 'nudge'),
        lt(approvals.createdAt, new Date(now - NUDGE_TTL_MS)),
      ),
    )
    .returning({ conversationId: approvals.conversationId })
  for (const n of nudges) {
    await db.insert(messages).values({
      conversationId: n.conversationId,
      direction: 'outbound',
      senderType: 'system',
      content: 'A follow-up draft waited a day without approval and was dropped.',
      status: 'sent',
    })
  }
}

export async function runApprovalExpiry(db: Db) {
  for (const shop of await db.select({ id: organizations.id }).from(organizations)) {
    await inShop(shop.id, () => expireShop(db)).catch((err) =>
      log.error('[approval-expiry] failed', { shopId: shop.id, error: err }),
    )
  }
}

export function startApprovalExpiry(db: Db) {
  const timer = setInterval(() => {
    runApprovalExpiry(db).catch((err) => log.error('[approval-expiry] run failed', err))
  }, CHECK_MS)
  return () => clearInterval(timer)
}
