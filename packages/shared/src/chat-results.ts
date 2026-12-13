/**
 * What came of a stretch of chat the AI handled: sold, didn't buy, or not shopping. Like Gorgias's "orders
 * influenced" (an order in the chat within a short window), with returns counted against it, which no one else does.
 * The link is the order's chat and time, not proof the AI caused the sale: say "sales after AI chats".
 */

/** Days after a stretch ends during which an order in the chat still counts as its sale (Gorgias uses 3). */
export const CHAT_RESULT_WINDOW_DAYS = 3

/**
 * - `open`: the window hasn't passed and nothing was ordered yet;
 * - `sold`: an order in the chat during the stretch or within the window;
 * - `lost`: the customer was shopping and nothing was ordered;
 * - `support`: not shopping (where's my order, a question) and nothing was ordered.
 */
export const CHAT_RESULTS = ['open', 'sold', 'lost', 'support'] as const
export type ChatResult = (typeof CHAT_RESULTS)[number]

/**
 * How strong the link between the chat and its sale is, strongest first (Gorgias splits its credit the same way):
 * the AI placed the order, or the customer bought a product the AI showed, or they ordered after the chat.
 */
export const CHAT_RESULT_CREDITS = ['ai_order', 'suggested', 'after_chat'] as const
export type ChatResultCredit = (typeof CHAT_RESULT_CREDITS)[number]

/**
 * Why a shopping customer didn't buy. Fixed, so reports can count them; the note keeps the detail. The AI can fix
 * `ai_mistake`, `not_found` (when the product is there) and `slow_or_no_reply`; the rest are for the owner (stock,
 * price, delivery, payment).
 */
export const LOST_REASONS = [
  'price',
  'out_of_stock',
  'not_found',
  'delivery',
  'payment_or_trust',
  'slow_or_no_reply',
  'ai_mistake',
  'just_looking',
  'other',
] as const
export type LostReason = (typeof LOST_REASONS)[number]

/** What the owner reads for each reason. */
export const LOST_REASON_LABELS: Record<LostReason, string> = {
  price: 'Price',
  out_of_stock: 'Sold out',
  not_found: 'Couldn’t find it',
  delivery: 'Delivery',
  payment_or_trust: 'Payment or trust',
  slow_or_no_reply: 'Slow or no reply',
  ai_mistake: 'AI got it wrong',
  just_looking: 'Just looking',
  other: 'Other',
}
