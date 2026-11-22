/**
 * The Today page: the one list of everything waiting for a person, ranked, and how the shop did since yesterday.
 * Built on the server from asks, owner questions, posts waiting for OK, orders to confirm and chats handed over.
 */
import type { ApprovalKind, AskRisk } from './index.ts'

/** What a Today item is about, as its chip says it. */
export const TODAY_KINDS = [
  'money',
  'order',
  'question',
  'post',
  'change',
  'return',
  'draft',
  'action',
  'handed_over',
  'test',
  'review',
] as const
export type TodayKind = (typeof TODAY_KINDS)[number]

/** The one button a Today item gets: approve an ask, answer a question, confirm an order, approve a post, or open it. */
export type TodayAction =
  | { do: 'approve'; askId: string; label: string }
  | { do: 'answer'; askId: string; label: string; options: string[] }
  | { do: 'confirm_order'; orderId: string; label: string }
  | { do: 'approve_post'; postId: string; label: string }
  | { do: 'open'; href: string; label: string }

export type TodayItem = {
  /** Unique across sources: "ask:<id>", "order:<id>", "post:<id>", "question:<id>", "chat:<id>". */
  id: string
  kind: TodayKind
  /** The ask's own kind, when it is one (for group approve: only the same kind goes together). */
  askKind: ApprovalKind | null
  title: string
  detail: string | null
  /** For an ask: the line of the shop's rules the AI followed, checked to be really there. */
  rule?: { skill: string; line: number; text: string } | null
  /** Money at stake, in `currency`, when there is any. */
  amount: number | null
  currency: string | null
  risk: AskRisk
  /** When silence becomes no, or when it goes out (a post); null when nothing closes. */
  dueAt: string | null
  since: string
  action: TodayAction
  /** Somewhere to read more (the chat, the order). */
  href: string | null
  /**
   * Why it must be decided on its own rather than in a group approve (money, high risk, a blocked card, a draft
   * with an empty value); null when it can go with others of its kind. Only items with a one-tap action group at all.
   */
  heldFromGroup: string | null
}

/** Drafts and messages that still hold a blank to fill ("Hi {name}"), which never go out in a group. */
export const hasEmptyValue = (text: string | null | undefined) => !text?.trim() || /\{[\w .-]*\}/.test(text)

/** Whether an item can be ticked for a group approve: a one-tap action and nothing holding it back. */
export const groupable = (item: TodayItem) =>
  item.heldFromGroup === null && ['approve', 'confirm_order', 'approve_post'].includes(item.action.do)

export type TodayNumber = { key: string; label: string; value: string; note: string | null }

/** Chats where a customer was ready to buy, how many got a checkout link, and why the rest didn't. */
export type UnmetDemand = {
  days: number
  asked: number
  linked: number
  reasons: { reason: string; chats: number }[]
  /** What customers asked for that the product search couldn't find, most asked first. */
  notFound: { query: string; times: number }[]
}

/** What customers talked about, as the AI grouped the latest night's chats. */
export type CustomerThemes = {
  day: string
  items: { title: string; chats: number; quotes: { text: string; who: string }[] }[]
}

export type TodayData = {
  /** Sold since yesterday and how that compares with the same hours a week before. */
  sold: { total: number; orders: number; weekAgo: number; currency: string }
  needs: TodayItem[]
  /** Since yesterday, with zero values left out; `hidden` names what was zero. */
  numbers: TodayNumber[]
  hidden: string[]
  demand: UnmetDemand
  /** Null until the first night with enough chats. */
  themes: CustomerThemes | null
  /** Today's bookings that are still on, earliest first; empty for a shop without bookings. */
  bookings: { id: string; startsAt: string; customer: string; service: string }[]
  /** This month against the owner's sales target, in the shop's time zone; null without a target. */
  target: { sold: number; target: number; daysLeft: number; currency: string } | null
}
