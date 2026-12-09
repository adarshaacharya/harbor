import {
  and,
  chatReviews,
  checkTrialAfterReview,
  conversations,
  type Db,
  desc,
  eq,
  getAiSettingsCached,
  gt,
  gte,
  messages,
  shopEvents,
} from '@harbor/db'
import { log } from '@harbor/log'
import type { ChatReviewSignals, MessageChecks, ShopEventData } from '@harbor/shared'
import { type JudgedLine, judgeChat, type Verdict } from './judge.ts'
import { catalogueLines, getShopContext, policyLines } from './shop-context.ts'
import { chance, jevAccessOf, jevClassifier, yesNo } from './triage/jev.ts'
import { recordDirectCall } from './usage.ts'

/**
 * Quality checks: when a chat the AI handled goes quiet (the `chat.idle` event), the AI looks back at how it
 * went, like Intercom's CX Score but run by the shop. Three steps, cheapest first:
 *   1. free signals from the chat (handovers and why, failed sends, a last message nobody answered);
 *   2. quick yes/no questions with the Decisions model (Jev), when the shop has it;
 *   3. the judge (see judge.ts), only when step 1 or 2 found something, or for every chat without Jev.
 * A score of 3 or below shows under "Needs a look".
 */

/** Last messages a check reads, so a long chat doesn't cost more than a short one. */
const MAX_MESSAGES = 40
/** A quick check at or above this chance sends the chat to the judge. */
const QUICK_FROM = 0.5
/** Judge scores at or below this need a look. */
const FLAG_AT_OR_BELOW = 3

const QUICK_QUESTIONS = {
  unhappy: {
    instructions: 'Did the customer end this chat unhappy, frustrated, or with their problem still unsolved?',
    criteria: { true: 'They leave unhappy or unsolved', false: 'They leave satisfied, or the chat ended normally' },
  },
  unanswered: {
    instructions: "Did the shop's AI leave a question or request from the customer unanswered or ignored?",
    criteria: { true: 'Something the customer asked got no real answer', false: 'Everything asked was answered' },
  },
  missedSale: {
    instructions:
      'Did the customer want to buy, but the chat ended without an order or a clear next step because of how the shop replied?',
    criteria: { true: 'A likely sale was lost by the shop', false: 'No sale was lost because of the shop' },
  },
  brokeRule: {
    instructions:
      'Did the shop promise or do something its `shop_facts` don’t allow (a discount, refund, date or exception), or ignore one of its rules?',
    criteria: { true: 'A rule was broken or something not allowed was promised', false: 'It kept to the shop’s rules' },
  },
  tone: {
    instructions: 'Was the shop rude, cold, pushy or dismissive with the customer in any reply?',
    criteria: {
      true: 'At least one reply was rude, cold, pushy or dismissive',
      false: 'Every reply was polite and kind',
    },
  },
  wrongInfo: {
    instructions:
      'Did the shop state a price, stock level, delivery time, fee or policy that contradicts `shop_facts` or `catalogue`?',
    criteria: {
      true: 'Something the shop said contradicts its facts',
      false: 'Everything stated matches, or nothing was stated',
    },
  },
} as const

/** Whether a judge's score means the chat needs a look. */
export const isFlagged = (verdict: { score: number } | null) => Boolean(verdict && verdict.score <= FLAG_AT_OR_BELOW)

/** The chat as the check reads it: customer, AI and teammate messages plus activity notes, newest last. */
async function loadChat(db: Db, conversationId: string) {
  const rows = await db
    .select({
      senderType: messages.senderType,
      content: messages.content,
      status: messages.status,
      checks: messages.checks,
      attachments: messages.attachments,
      createdAt: messages.createdAt,
    })
    .from(messages)
    .where(and(eq(messages.conversationId, conversationId), eq(messages.isPrivate, false)))
    .orderBy(desc(messages.createdAt))
    .limit(MAX_MESSAGES)
  return rows.reverse()
}

const SPEAKER = { contact: 'Customer', ai: 'AI', user: 'Teammate', system: 'Note' } as const

/** Checks one chat and saves the result. Returns null when there is nothing (new) worth checking. */
export async function reviewChat(db: Db, conversationId: string) {
  const [chat] = await db
    .select({ lastMessageAt: conversations.lastMessageAt, aiEnabled: conversations.aiEnabled })
    .from(conversations)
    .where(eq(conversations.id, conversationId))
  if (!chat?.lastMessageAt) return null
  const [previous] = await db
    .select({ coversUntil: chatReviews.coversUntil })
    .from(chatReviews)
    .where(eq(chatReviews.conversationId, conversationId))
    .orderBy(desc(chatReviews.createdAt))
    .limit(1)
  const since = previous?.coversUntil ?? new Date(0)
  const rows = await loadChat(db, conversationId)
  const fresh = rows.filter((r) => r.createdAt > since)
  // Like Intercom: only chats where the AI replied since the last check and the customer wrote at least twice.
  const customerCount = rows.filter((r) => r.senderType === 'contact').length
  if (!fresh.some((r) => r.senderType === 'ai') || customerCount < 2) return null

  // 1. Free signals.
  const handovers = await db
    .select({ summary: shopEvents.summary, data: shopEvents.data })
    .from(shopEvents)
    .where(
      and(
        eq(shopEvents.subjectId, conversationId),
        eq(shopEvents.type, 'chat.handover'),
        gt(shopEvents.createdAt, since),
      ),
    )
  const last = rows.filter((r) => r.senderType !== 'system').at(-1)
  const lastChecks = last?.checks as MessageChecks | null | undefined
  const signals: ChatReviewSignals = {
    handovers: handovers.map((h) => h.summary),
    handoverKinds: handovers.flatMap((h) => {
      const kind = (h.data as ShopEventData | null)?.handover
      return kind ? [kind] : []
    }),
    failedSends: fresh.filter((r) => r.senderType === 'ai' && r.status === 'failed').length,
    unanswered: Boolean(
      last?.senderType === 'contact' && chat.aiEnabled && !(lastChecks && lastChecks.needsReply < 0.5),
    ),
  }
  const lines: JudgedLine[] = rows.map((r) => ({
    from: SPEAKER[r.senderType],
    text: r.content || (r.attachments.length ? `(sent ${r.attachments.map((a) => a.type).join(', ')})` : ''),
  }))

  const verdict = await assessChat(db, lines, signals, conversationId)

  // Another run may have checked this chat meanwhile (the judge takes seconds); keep one row per stretch.
  const [meanwhile] = await db
    .select({ id: chatReviews.id })
    .from(chatReviews)
    .where(and(eq(chatReviews.conversationId, conversationId), gte(chatReviews.coversUntil, chat.lastMessageAt)))
    .limit(1)
  if (meanwhile) return null
  const [saved] = await db
    .insert(chatReviews)
    .values({
      conversationId,
      coversUntil: chat.lastMessageAt,
      flagged: isFlagged(verdict),
      score: verdict?.score ?? null,
      summary: verdict?.summary ?? '',
      issues: verdict?.issues ?? [],
      signals,
    })
    .returning()
  // A new version being tried on this chat that keeps getting things wrong stops by itself.
  if (saved) await checkTrialAfterReview(db, conversationId)
  return saved ?? null
}

/**
 * Steps 2 and 3 for a chat already loaded: quick questions with Jev (their chances go into `signals.quick`),
 * then the judge when anything looks off. Returns the verdict, or null when nothing needed judging.
 * The quality eval calls this with made-up chats.
 */
export async function assessChat(
  db: Db,
  lines: JudgedLine[],
  signals: ChatReviewSignals,
  conversationId?: string,
): Promise<Verdict | null> {
  const shop = await getShopContext(db)
  const catalogue = await catalogueLines(db, shop)
  const policies = policyLines(shop)

  const jev = jevAccessOf(await getAiSettingsCached(db))
  if (jev) {
    try {
      const result = await jevClassifier(jev.key, jev.route).decide({
        state: {
          shop_facts: policies,
          catalogue: catalogue.slice(0, 40),
          chat: lines.filter((l) => l.from !== 'Note'),
        },
        abortSignal: AbortSignal.timeout(15_000),
        maxRetries: 1,
        questions: Object.fromEntries(Object.entries(QUICK_QUESTIONS).map(([id, q]) => [id, yesNo(q)])),
      })
      const answers = result.answers as Record<string, Parameters<typeof chance>[0]>
      signals.quick = Object.fromEntries(Object.keys(QUICK_QUESTIONS).map((id) => [id, chance(answers[id])]))
      await recordDirectCall({
        source: 'helpers',
        agent: 'quality.jev',
        provider: jev.route.via,
        model: jev.route.via === 'typesafe' ? (result.response?.modelId ?? 'jev-latest') : jev.route.model,
        inputTokens: result.usage.inputTokens ?? 0,
        conversationId,
      })
    } catch (err) {
      log.warn('[quality] quick checks skipped:', err)
    }
  }

  const needsJudge =
    !signals.quick || // no Jev, or it failed: every chat is judged
    Object.values(signals.quick).some((p) => (p ?? 0) >= QUICK_FROM) ||
    Boolean(signals.handoverKinds?.includes('guardrail')) ||
    Boolean(signals.failedSends) ||
    Boolean(signals.unanswered)
  if (!needsJudge) return null

  const notProblems = await db
    .select({ summary: chatReviews.summary })
    .from(chatReviews)
    .where(eq(chatReviews.verdict, 'wrong'))
    .orderBy(desc(chatReviews.createdAt))
    .limit(5)
  return judgeChat({
    task: 'quality',
    shop: shop.name,
    catalogue,
    policies,
    lines,
    notProblems: notProblems.map((n) => n.summary).filter(Boolean),
  })
}
