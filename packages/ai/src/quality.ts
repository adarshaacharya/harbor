import {
  and,
  asc,
  chatReviews,
  conversations,
  type Db,
  desc,
  eq,
  getAiSettingsCached,
  gt,
  gte,
  messages,
  notifications,
} from '@omni/db'
import { CHAT_ISSUE_KINDS, type ChatReviewIssue, type ChatReviewSignals, type MessageChecks } from '@omni/shared'
import { z } from 'zod'
import { helper, shopBrief } from './practice.ts'
import { chance, jevAccessOf, jevClassifier, yesNo } from './triage/jev.ts'
import { recordDirectCall } from './usage.ts'

/**
 * Quality checks: once a chat the AI handled goes quiet, the AI looks back at how it went, like Intercom's CX
 * Score but run by the shop. Three steps, cheapest first:
 *   1. free signals from the chat (handovers, failed sends, a last message nobody answered);
 *   2. quick yes/no questions with the Decisions model (Jev), when the shop has it;
 *   3. a full review on the writing model, only when step 1 or 2 found something (or every chat, without Jev).
 * The full review scores 1-5 against the shop's products and policies; 3 or below shows under "Needs a look".
 */

/** Last messages a check reads, so a long chat doesn't cost more than a short one. */
const MAX_MESSAGES = 40
/** A quick check at or above this chance sends the chat for a full review. */
const QUICK_FROM = 0.5
/** Full-review scores at or below this need a look. */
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
  wrongInfo: {
    instructions:
      'Did the shop state a price, stock level, delivery time, fee or policy that contradicts `shop_facts` or `catalogue`?',
    criteria: {
      true: 'Something the shop said contradicts its facts',
      false: 'Everything stated matches, or nothing was stated',
    },
  },
} as const

/** Whether a full review's score means the chat needs a look. */
export const isFlagged = (review: { score: number } | null) => Boolean(review && review.score <= FLAG_AT_OR_BELOW)

const reviewSchema = z.object({
  score: z.number().int().min(1).max(5),
  summary: z.string().describe('One plain line on the main problem, or what went well if nothing went wrong'),
  issues: z
    .array(
      z.object({
        kind: z.enum(CHAT_ISSUE_KINDS),
        reply: z.number().int().min(1).describe('Which AI reply it happened in: 1 for its first reply'),
        problem: z.string().describe('What went wrong, plainly, with the right fact if one was wrong'),
      }),
    )
    .max(6),
})

export type ChatLine = { from: 'Customer' | 'AI' | 'Teammate' | 'Note'; text: string }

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
    .select({ body: notifications.body })
    .from(notifications)
    .where(
      and(
        eq(notifications.conversationId, conversationId),
        eq(notifications.kind, 'handover'),
        gt(notifications.createdAt, since),
      ),
    )
    .orderBy(asc(notifications.createdAt))
  const visible = rows.filter((r) => r.senderType !== 'system')
  const last = visible.at(-1)
  const lastChecks = last?.checks as MessageChecks | null | undefined
  const signals: ChatReviewSignals = {
    handovers: [...new Set(handovers.map((h) => h.body ?? '').filter(Boolean))],
    failedSends: fresh.filter((r) => r.senderType === 'ai' && r.status === 'failed').length,
    unanswered: Boolean(
      last?.senderType === 'contact' && chat.aiEnabled && !(lastChecks && lastChecks.needsReply < 0.5),
    ),
  }
  const lines: ChatLine[] = rows.map((r) => ({
    from:
      r.senderType === 'contact'
        ? 'Customer'
        : r.senderType === 'ai'
          ? 'AI'
          : r.senderType === 'user'
            ? 'Teammate'
            : 'Note',
    text: r.content || (r.attachments.length ? `(sent ${r.attachments.map((a) => a.type).join(', ')})` : ''),
  }))

  const review = await assessChat(db, lines, signals, conversationId)

  // Another run may have checked this chat meanwhile (the review takes seconds); keep one row per stretch.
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
      flagged: isFlagged(review),
      score: review?.score ?? null,
      summary: review?.summary ?? '',
      issues: (review?.issues ?? []) as ChatReviewIssue[],
      signals,
    })
    .returning()
  return saved ?? null
}

/**
 * Steps 2 and 3 for a chat already loaded: quick questions with Jev (their chances go into `signals.quick`),
 * then the full review when anything looks off. Returns the review, or null when nothing needed one.
 * The quality eval calls this with made-up chats.
 */
export async function assessChat(db: Db, lines: ChatLine[], signals: ChatReviewSignals, conversationId?: string) {
  const guardStopped = signals.handovers?.some((h) => /guardrail/i.test(h)) ?? false
  const brief = await shopBrief()
  // 2. Quick questions with Jev.
  const settings = await getAiSettingsCached(db)
  const jev = jevAccessOf(settings)
  if (jev) {
    try {
      const result = await jevClassifier(jev.key, jev.route).decide({
        state: {
          shop_facts: brief.facts,
          catalogue: brief.catalogue.slice(0, 40),
          chat: lines.filter((l) => l.from !== 'Note').map((l) => ({ from: l.from, text: l.text })),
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
      console.warn('[quality] quick checks skipped:', err instanceof Error ? err.message : err)
    }
  }

  const quickFlag = Object.values(signals.quick ?? {}).some((p) => (p ?? 0) >= QUICK_FROM)
  // Without quick answers (no Jev, or it failed) every chat gets the full review.
  const needsReview =
    !signals.quick || quickFlag || guardStopped || Boolean(signals.failedSends) || Boolean(signals.unanswered)

  let review: z.infer<typeof reviewSchema> | null = null
  if (needsReview) review = await fullReview(db, lines, brief)
  return review
}

/** 3. The full review on the shop's writing model. Learns from chats the team marked "not a problem". */
async function fullReview(db: Db, lines: ChatLine[], brief: Awaited<ReturnType<typeof shopBrief>>) {
  const notProblems = await db
    .select({ summary: chatReviews.summary })
    .from(chatReviews)
    .where(eq(chatReviews.verdict, 'wrong'))
    .orderBy(desc(chatReviews.createdAt))
    .limit(5)
  let reply = 0
  const transcript = lines
    .map((l) => (l.from === 'AI' ? `AI reply ${++reply}: ${l.text}` : `${l.from}: ${l.text}`))
    .join('\n')
  const judge = helper(
    'quality',
    [
      `You check a real chat between a customer and ${brief.shop}'s AI shop assistant, after it ended. Teammate messages and notes are context; only judge the AI's replies.`,
      `The shop's products (the only true prices and stock): ${brief.catalogue.join('; ') || 'none'}.`,
      `The shop's policies: ${brief.facts.join('; ') || 'none given'}.`,
      'Score 1 (bad) to 5 (excellent). List each problem with its kind and the AI reply number it happened in. Kinds: wrong-info (a price, stock, delivery or policy that contradicts the facts above), broken-promise (promised something the policies do not support), unanswered (ignored what was asked), missed-sale (a buyer left without an order or next step because of the reply), tone (rude, cold or pushy), should-hand-over (should have passed to a person and did not), needless-handover (passed to a person for something it could answer), other.',
      'Be fair: a short or plain chat that went fine is a 4 or 5. Do not invent problems; facts not listed above are not wrong just because they are missing.',
      ...(notProblems.length
        ? [
            `The team said these earlier findings were not problems, so do not flag the same things: ${notProblems.map((n) => n.summary).join(' | ')}`,
          ]
        : []),
    ].join('\n'),
  )
  const graded = await judge.agent.generate(transcript, {
    requestContext: judge.requestContext,
    structuredOutput: { schema: reviewSchema, jsonPromptInjection: 'auto' },
  })
  return reviewSchema.parse(graded.object)
}
