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
}

export type TodayNumber = { key: string; label: string; value: string; note: string | null }

export type TodayData = {
  /** Sold since yesterday and how that compares with the same hours a week before. */
  sold: { total: number; orders: number; weekAgo: number; currency: string }
  needs: TodayItem[]
  /** Since yesterday, with zero values left out; `hidden` names what was zero. */
  numbers: TodayNumber[]
  hidden: string[]
}
