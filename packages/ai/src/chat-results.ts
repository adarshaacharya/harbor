import {
  and,
  type Db,
  desc,
  eq,
  gte,
  isNotNull,
  lte,
  messages,
  recordChatResult,
  type SettledResult,
  settleChatResults,
} from '@harbor/db'
import { recordFeedback } from './feedback.ts'

/**
 * Chat results (see chat-results.ts in @harbor/db) as Mastra feedback on the AI's trace: each sale or lost chat is
 * marked on the last AI reply of its stretch, so Studio, experiments and scores can be read by what sold, not only by
 * how the replies read. A record, like owner feedback: it never fails the settling it comes from.
 */

/** The trace of the last AI reply in a stretch. */
export async function stretchTraceId(db: Db, r: Pick<SettledResult, 'conversationId' | 'startedAt' | 'endedAt'>) {
  const [last] = await db
    .select({ traceId: messages.aiTraceId })
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, r.conversationId),
        eq(messages.senderType, 'ai'),
        isNotNull(messages.aiTraceId),
        gte(messages.createdAt, new Date(r.startedAt)),
        lte(messages.createdAt, new Date(r.endedAt)),
      ),
    )
    .orderBy(desc(messages.createdAt))
    .limit(1)
  return last?.traceId ?? null
}

/**
 * A sale is worth what was kept (1 when nothing came back, 0 when all of it did); a lost chat is 0. Open and support
 * stretches say nothing about selling, so they get none.
 */
export function resultFeedback(r: SettledResult) {
  if (r.result === 'sold') {
    const kept = r.sales > 0 ? Math.max(0, r.sales - r.returned) / r.sales : 1
    const back = r.returned > 0 ? `, ${r.returned} returned` : ''
    return { value: Math.round(kept * 100) / 100, comment: `Sold ${r.sales}${back} (${r.credit ?? 'after_chat'})` }
  }
  if (r.result === 'lost') return { value: 0, comment: 'Didn’t buy' }
  return null
}

/** Settles the shop's recent results (or one chat's) and marks each one that changed on its trace. */
export async function settleAndMarkResults(db: Db, conversationId?: string) {
  const changed = await settleChatResults(db, conversationId)
  for (const r of changed) {
    const feedback = resultFeedback(r)
    if (feedback)
      await recordFeedback({ traceId: await stretchTraceId(db, r), type: 'chat-result', source: 'system', ...feedback })
  }
  return changed
}

/** When a chat goes quiet: its stretch written, then settled at once, so an order placed in the chat shows. */
export async function recordAndSettleChat(db: Db, conversationId: string) {
  const saved = await recordChatResult(db, conversationId)
  if (saved) await settleAndMarkResults(db, conversationId)
  return saved
}
