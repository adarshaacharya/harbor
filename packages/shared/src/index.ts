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
})
export type SendMessageBody = z.infer<typeof sendMessageBody>

export type ConversationListItem = {
  id: string
  channel: Channel
  status: ConversationStatus
  aiEnabled: boolean
  lastMessageAt: string | null
  contact: { id: string; name: string | null; phone: string | null }
  lastMessage: string | null
}

export type MessageItem = {
  id: string
  direction: 'inbound' | 'outbound'
  senderType: 'contact' | 'user' | 'ai' | 'system'
  content: string
  status: string
  createdAt: string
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
      table: 'messages' | 'conversations'
      op: 'insert' | 'update'
      id: string
      conversationId: string
    }
  | { type: 'ping' }
