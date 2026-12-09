import { type Db, getAgentCached } from '@harbor/db'
import type { CustomerToolGroup } from '@harbor/shared'
import { BOOKING_TOOL_IDS } from '../booking-tools.ts'

/**
 * Which of the sales harness's tools sit in each group a customer agent may be given (CUSTOMER_TOOL_GROUPS names
 * them for the owner). A tool in no group (knowledge, profile, handover, follow-ups, notes) every agent keeps.
 */
const GROUP_TOOLS: Record<Exclude<CustomerToolGroup, 'apis' | 'bookings'>, string[]> = {
  products: [
    'search-products',
    'send-product-photos',
    'send-product-cards',
    'notify-when-back-in-stock',
    'notify-when-cheaper',
    'offer-price',
    'check-coupon',
    'referral-code',
    'stamp-card',
    'points',
    'delivery-fee',
  ],
  'order-lookup': [
    'check-orders',
    'find-order',
    'send-code',
    'invoice-link',
    'mark-delivered',
    'delivery-confirmed',
    'pay-by',
    'statement-link',
  ],
  orders: ['place-order', 'confirm-order', 'cancel-order', 'change-order', 'send-payment-link', 'store-checkout'],
  returns: ['check-return', 'start-return', 'return-status', 'request-refund'],
}

/** The group a tool belongs to, or none: the shop's own API tools are "custom-…". */
function groupOf(toolId: string): CustomerToolGroup | undefined {
  if (toolId.startsWith('custom-')) return 'apis'
  if (BOOKING_TOOL_IDS.has(toolId)) return 'bookings'
  return (Object.keys(GROUP_TOOLS) as (keyof typeof GROUP_TOOLS)[]).find((g) => GROUP_TOOLS[g].includes(toolId))
}

/** Whether the agent speaking may use a tool: the sales agent may use them all; a customer agent, its groups. */
export async function mayUse(db: Db, agentKey: string, toolId: string) {
  if (agentKey === 'sales') return true
  const group = groupOf(toolId)
  return !group || (await getAgentCached(db, agentKey)).toolGroups.includes(group)
}
