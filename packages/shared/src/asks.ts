/**
 * The rules every ask follows, set in code so no prompt can change them: how much is at stake (risk), whether Undo
 * can put it back, when silence becomes no, and values nobody may approve. The server, the worker and the agents
 * all read them from here, so a card says the same thing wherever it shows.
 */
import type { ApprovalKind, AskRisk, AskUndo } from './index.ts'

const HOUR = 60 * 60_000

/** How long each kind of ask waits before it counts as no. */
export const ASK_EXPIRY_MS: Record<ApprovalKind, number> = {
  reply: 24 * HOUR,
  nudge: 24 * HOUR,
  payment_link: 2 * HOUR,
  custom_action: 2 * HOUR,
  order_change: 48 * HOUR,
  payment_check: 48 * HOUR,
  return: 72 * HOUR,
  refund: 7 * 24 * HOUR,
  change: 24 * HOUR,
  question: 24 * HOUR,
}

export const askExpiresAt = (kind: ApprovalKind, from = new Date()) => new Date(from.getTime() + ASK_EXPIRY_MS[kind])

/** Money moves, so a teammate checks every one; order changes and returns touch what a customer was promised. */
const KIND_RISK: Record<ApprovalKind, AskRisk> = {
  refund: 'high',
  payment_check: 'high',
  payment_link: 'high',
  order_change: 'medium',
  return: 'medium',
  custom_action: 'medium',
  reply: 'low',
  nudge: 'low',
  change: 'low',
  question: 'low',
}

/** A sent message or moved money can't be taken back; an order change or a return can be partly reversed by hand. */
const KIND_UNDO: Record<ApprovalKind, AskUndo> = {
  refund: 'no',
  payment_check: 'no',
  payment_link: 'no',
  order_change: 'partly',
  return: 'partly',
  custom_action: 'no',
  reply: 'no',
  nudge: 'no',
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
