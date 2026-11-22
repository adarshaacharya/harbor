/**
 * The rules every ask follows, set in code so no prompt can change them: how much is at stake (risk), whether Undo
 * can put it back, when silence becomes no, and values nobody may approve. The server, the worker and the agents
 * all read them from here, so a card says the same thing wherever it shows.
 */
import { z } from 'zod'
import type { ApprovalKind, AskRisk, AskUndo } from './index.ts'

const HOUR = 60 * 60_000

/** How long each kind of ask waits before it counts as no. */
export const ASK_EXPIRY_MS: Record<ApprovalKind, number> = {
  reply: 24 * HOUR,
  nudge: 24 * HOUR,
  // Meta lets a page answer a comment privately for 7 days; a day keeps it timely.
  comment_reply: 24 * HOUR,
  payment_link: 2 * HOUR,
  custom_action: 2 * HOUR,
  order_change: 48 * HOUR,
  payment_check: 48 * HOUR,
  return: 72 * HOUR,
  refund: 7 * 24 * HOUR,
  referral_reward: 7 * 24 * HOUR,
  change: 24 * HOUR,
  question: 24 * HOUR,
}

export const askExpiresAt = (kind: ApprovalKind, from = new Date()) => new Date(from.getTime() + ASK_EXPIRY_MS[kind])

/** Money moves, so a teammate checks every one; order changes and returns touch what a customer was promised. */
const KIND_RISK: Record<ApprovalKind, AskRisk> = {
  refund: 'high',
  referral_reward: 'medium',
  payment_check: 'high',
  payment_link: 'high',
  order_change: 'medium',
  return: 'medium',
  custom_action: 'medium',
  reply: 'low',
  nudge: 'low',
  comment_reply: 'low',
  change: 'low',
  question: 'low',
}

/** A sent message or moved money can't be taken back; an order change or a return can be partly reversed by hand. */
const KIND_UNDO: Record<ApprovalKind, AskUndo> = {
  refund: 'no',
  referral_reward: 'no',
  payment_check: 'no',
  payment_link: 'no',
  order_change: 'partly',
  return: 'partly',
  custom_action: 'no',
  reply: 'no',
  nudge: 'no',
  comment_reply: 'no',
  change: 'yes',
  question: 'no',
}

export const riskOfKind = (kind: ApprovalKind) => KIND_RISK[kind]
export const undoOfKind = (kind: ApprovalKind) => KIND_UNDO[kind]

const RISK_ORDER: AskRisk[] = ['low', 'medium', 'high']
/** The higher of two risks: a card is as risky as its riskiest change. */
export const higherRisk = (a: AskRisk, b: AskRisk): AskRisk => (RISK_ORDER.indexOf(a) >= RISK_ORDER.indexOf(b) ? a : b)

/** A price move bigger than this (either way) is medium risk. */
export const BIG_PRICE_MOVE = 0.2
/** A discount of this much or more can't be approved: it's almost giving the item away, usually a typo. */
export const MAX_DISCOUNT_PERCENT = 90

/**
 * What changing a price from `from` to `to` risks, and why it can't be approved if so. A price of zero or less is
 * blocked; below the item's cost is high (the shop loses money on each sale); a move over 20% is medium.
 */
export function priceRisk(input: { from?: number | null; to: number; cost?: number | null }): {
  risk: AskRisk
  blocked?: string
  note?: string
} {
  if (!(input.to > 0)) return { risk: 'high', blocked: 'A price must be more than zero.' }
  if (input.cost != null && input.cost > 0 && input.to < input.cost)
    return { risk: 'high', note: 'This is below what the item costs you.' }
  if (input.from != null && input.from > 0 && Math.abs(input.to - input.from) / input.from > BIG_PRICE_MOVE)
    return { risk: 'medium' }
  return { risk: 'low' }
}

/** A discount nobody may approve, or undefined when it's fine. */
export const blockedDiscount = (percent: number) =>
  percent >= MAX_DISCOUNT_PERCENT ? `A discount of ${MAX_DISCOUNT_PERCENT}% or more can't be approved.` : undefined

/** Actions a wider yes may never cover: anything that moves money always asks, every time. */
export const MONEY_ALLOW_ACTIONS: readonly string[] = [
  'paymentLinks',
  'payment_link',
  'payment_check',
  'refund',
  'apply-payout',
  'check-payout',
]

/** A wider yes the owner gave from a card, as the AI permissions page lists it. */
export type AllowRule = {
  id: string
  /** A permission ("orderChanges") or an owner tool ("update-price"). */
  action: string
  scope: 'chat' | 'agent'
  scopeId: string
  until: string
  createdAt: string
}

/** How long each wider yes lasts: a chat's for a couple of hours, an agent's for the days the owner picks. */
export const CHAT_ALLOW_MS = 2 * HOUR
export const AGENT_ALLOW_DAYS = [7, 30, 90] as const

/**
 * A wider yes picked from a card's Approve menu: this assistant chat for a couple of hours, or the agent that asked
 * for some days. The server works out the rule's action and place from the ask itself, never from the browser.
 */
export const allowChoice = z.discriminatedUnion('scope', [
  z.object({ scope: z.literal('chat') }),
  z.object({ scope: z.literal('agent'), days: z.union([z.literal(7), z.literal(30), z.literal(90)]) }),
])
export type AllowChoice = z.infer<typeof allowChoice>

/** Where a card's wider yes can apply; null when it can't (money, high risk, a question, a plan). */
export type AllowOptions = { chat: boolean; agent: string } | null

export const allowUntil = (choice: AllowChoice, now = Date.now()) =>
  new Date(now + (choice.scope === 'chat' ? CHAT_ALLOW_MS : choice.days * 24 * HOUR))
