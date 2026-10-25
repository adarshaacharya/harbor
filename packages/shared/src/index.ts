import { z } from 'zod'

export const CHANNELS = ['whatsapp', 'instagram', 'messenger', 'email', 'widget'] as const
export type Channel = (typeof CHANNELS)[number]

export const CONVERSATION_STATUSES = ['open', 'pending', 'resolved'] as const
export type ConversationStatus = (typeof CONVERSATION_STATUSES)[number]

/** pg-boss queue names shared by the server (producer) and worker (consumer). */
export const QUEUES = {
  inboundWebhook: 'inbound.webhook',
  aiReply: 'ai.reply',
  sendMessage: 'message.send',
} as const

export type InboundWebhookJob = { eventId: string }
export type AiReplyJob = { conversationId: string; messageId: string }
export type SendMessageJob = { messageId: string }

export const sendMessageBody = z.object({
  text: z.string().trim().min(1).max(4096),
  /** A private note for teammates instead of a reply to the customer. */
  private: z.boolean().optional(),
  /** User ids @mentioned in a note. */
  mentions: z.array(z.string().max(64)).max(20).optional(),
})
export type SendMessageBody = z.infer<typeof sendMessageBody>

/** Inbox list filters. "active" = open or pending. */
export const conversationFilters = z.object({
  view: z.enum(['mine', 'unassigned', 'all']).default('all'),
  status: z.enum(['active', 'resolved', 'all']).default('active'),
  channel: z.enum(CHANNELS).optional(),
  label: z.string().max(60).optional(),
  handler: z.enum(['ai', 'human']).optional(),
  q: z.string().trim().max(100).optional(),
})
export type ConversationFilters = z.input<typeof conversationFilters>

export type ConversationCounts = { mine: number; unassigned: number; all: number; unread: number }

export const updateConversationBody = z.object({
  status: z.enum(CONVERSATION_STATUSES).optional(),
  assigneeUserId: z.string().max(64).nullable().optional(),
  labels: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
})
export type UpdateConversationBody = z.infer<typeof updateConversationBody>

export type ConversationListItem = {
  id: string
  channel: Channel
  status: ConversationStatus
  aiEnabled: boolean
  lastMessageAt: string | null
  contact: { id: string; name: string | null; phone: string | null }
  lastMessage: string | null
  lastMessageSender: 'contact' | 'user' | 'ai' | 'system' | null
  assignee: { id: string; name: string } | null
  labels: string[]
  unreadCount: number
}

export type MessageItem = {
  id: string
  direction: 'inbound' | 'outbound'
  senderType: 'contact' | 'user' | 'ai' | 'system'
  /** The teammate who wrote it, for replies and notes. */
  sender: { id: string; name: string } | null
  content: string
  status: string
  isPrivate: boolean
  mentions: string[]
  createdAt: string
}

export type TeamMember = { id: string; name: string; email: string; image: string | null; role: string }

export type LabelItem = { id: string; name: string; color: string; description: string | null; count: number }

export const labelBody = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .regex(/^[\p{L}\p{N}][\p{L}\p{N} _-]*$/u, 'Letters, numbers, spaces, - and _'),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Hex colour, e.g. #3B82F6'),
  description: z.string().trim().max(200).nullable().optional(),
})
export type LabelBody = z.infer<typeof labelBody>

export type CannedResponseItem = {
  id: string
  shortcut: string
  content: string
  createdBy: { id: string; name: string } | null
  updatedAt: string
}

export const cannedResponseBody = z.object({
  shortcut: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .regex(/^[a-z0-9][a-z0-9_-]*$/, 'Lowercase letters, numbers, - and _'),
  content: z.string().trim().min(1).max(2000),
})
export type CannedResponseBody = z.infer<typeof cannedResponseBody>

/** Fills {{name}} and {{first_name}} in a saved reply. */
export function fillTemplate(content: string, contact: { name: string | null }) {
  const name = contact.name?.trim() || ''
  return content.replace(/\{\{\s*first_name\s*\}\}/gi, name.split(/\s+/)[0] ?? '').replace(/\{\{\s*name\s*\}\}/gi, name)
}

export const variantInput = z.object({
  label: z.string().trim().min(1).max(80).default('Default'),
  sku: z.string().trim().max(80).optional(),
  price: z.number().nonnegative().max(9_999_999_999),
  stock: z.number().int().min(0).default(0),
})

export const createProductBody = z.object({
  name: z.string().trim().min(1).max(200),
  description: z.string().trim().max(2000).optional(),
  currency: z
    .string()
    .trim()
    .regex(/^[A-Z]{3}$/, 'ISO 4217 code, e.g. USD')
    .default('USD'),
  variants: z.array(variantInput).min(1).max(100),
})
export type CreateProductBody = z.infer<typeof createProductBody>

// Written out instead of variantInput.partial(): Zod 4 applies defaults inside optional fields,
// which would reset label and stock on a price-only update.
export const updateVariantBody = z.object({
  label: z.string().trim().min(1).max(80).optional(),
  sku: z.string().trim().max(80).optional(),
  price: z.number().nonnegative().max(9_999_999_999).optional(),
  stock: z.number().int().min(0).optional(),
})
export type UpdateVariantBody = z.infer<typeof updateVariantBody>

export type ProductItem = {
  id: string
  name: string
  description: string | null
  currency: string
  active: boolean
  variants: { id: string; label: string; sku: string | null; price: number; stock: number }[]
}

/** Postgres NOTIFY channel fed by database triggers on messages and conversations. */
export const REALTIME_CHANNEL = 'omni_events'

/** Pushed to browsers over the /ws WebSocket. */
export type RealtimeEvent =
  | {
      type: 'change'
      table: 'messages' | 'conversations' | 'contacts' | 'orders'
      op: 'insert' | 'update'
      id: string
      /** Null for contact changes and orders placed outside a conversation. */
      conversationId: string | null
    }
  | { type: 'ping' }

/** Structured customer memory, stored on contacts.attributes. */
export const customerAttributes = z.object({
  address: z.string().trim().max(300).optional(),
  city: z.string().trim().max(100).optional(),
  language: z.string().trim().max(60).optional(),
  /** Sizes by product type, e.g. { kurta: 'XL', shoes: '42' }. */
  sizes: z.record(z.string().trim().max(40), z.string().trim().max(20)).optional(),
  preferences: z.array(z.string().trim().max(120)).max(30).optional(),
  notes: z.array(z.string().trim().max(300)).max(30).optional(),
})
export type CustomerAttributes = z.infer<typeof customerAttributes>

export type CustomerProfile = {
  id: string
  name: string | null
  phone: string | null
  email: string | null
  attributes: CustomerAttributes
  identities: { channel: Channel; externalId: string }[]
}

/** Staff edits from the inbox replace the given fields wholesale. */
export const updateContactBody = customerAttributes.extend({
  name: z.string().trim().max(200).nullable().optional(),
  phone: z.string().trim().max(40).nullable().optional(),
  email: z.email().max(200).nullable().optional(),
})
export type UpdateContactBody = z.infer<typeof updateContactBody>

/** Website chat widget: public config, visitor-facing messages, and admin inbox types. */
export type WidgetConfig = { name: string; greeting: string; color: string }

export type WidgetMessage = {
  id: string
  from: 'visitor' | 'business'
  senderType: 'contact' | 'user' | 'ai' | 'system'
  content: string
  createdAt: string
}

export const widgetMessageBody = z.object({ text: z.string().trim().min(1).max(2000) })

/** Payload the server stores for a visitor message; parsed by the widget channel adapter. */
export type WidgetInboundPayload = {
  inboxKey: string
  visitorId: string
  messageId: string
  text: string
  sentAt: string
}

export const createWidgetInboxBody = z.object({
  name: z.string().trim().min(1).max(80),
  greeting: z.string().trim().max(300).default('Hi! How can we help you today?'),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, 'Hex colour, e.g. #D4441F')
    .default('#D4441F'),
})
export type CreateWidgetInboxBody = z.infer<typeof createWidgetInboxBody>

export type InboxItem = {
  id: string
  channel: Channel
  name: string
  externalAccountId: string
  aiEnabled: boolean
  config: Record<string, unknown>
  createdAt: string
}

/** Channels where Meta enforces the 24-hour customer service window. */
export const WINDOWED_CHANNELS: readonly Channel[] = ['whatsapp', 'instagram', 'messenger']

/** Orders: the AI places them as pending; a teammate confirms, fulfils or cancels. */
export const ORDER_STATUSES = ['pending', 'confirmed', 'fulfilled', 'cancelled'] as const
export type OrderStatus = (typeof ORDER_STATUSES)[number]

export type OrderLine = {
  id: string
  variantId: string | null
  productName: string
  variantLabel: string
  unitPrice: number
  quantity: number
}

export type OrderView = {
  id: string
  number: number
  status: OrderStatus
  currency: string
  total: number
  customerName: string | null
  phone: string | null
  address: string | null
  paymentMethod: string | null
  notes: string | null
  createdBy: 'contact' | 'user' | 'ai' | 'system'
  contact: { id: string; name: string | null; phone: string | null }
  conversationId: string | null
  lines: OrderLine[]
  cancelReason: string | null
  createdAt: string
  confirmedAt: string | null
  fulfilledAt: string | null
  cancelledAt: string | null
}

/** Staff order actions. `notify` is sent to the customer in the order's conversation when given. */
export const orderActionBody = z.object({ notify: z.string().trim().max(4096).optional() })
export const cancelOrderBody = orderActionBody.extend({ reason: z.string().trim().max(300).optional() })
export type OrderActionBody = z.infer<typeof orderActionBody>
export type CancelOrderBody = z.infer<typeof cancelOrderBody>

/** "NPR 2,500" or "USD 12.50": the currency code reads the same in every language. */
export function formatMoney(amount: number, currency: string) {
  try {
    return new Intl.NumberFormat('en', {
      style: 'currency',
      currency,
      currencyDisplay: 'code',
      minimumFractionDigits: Number.isInteger(amount) ? 0 : 2,
    })
      .format(amount)
      .replace(/\u00a0/g, ' ')
  } catch {
    return `${currency} ${amount}`
  }
}
