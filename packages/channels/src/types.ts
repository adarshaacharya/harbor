import type { Channel } from '@omni/shared'

export type InboundMessage = {
  kind: 'message'
  channel: Channel
  /** Channel-side account the message was sent to (e.g. WhatsApp phone_number_id). */
  accountId: string
  /** Display label for the account, used when auto-creating an inbox. */
  accountLabel?: string
  /** Channel-side sender id (e.g. wa_id). */
  from: string
  contactName?: string
  externalId: string
  timestamp: Date
  type: string
  text: string
  media?: { id: string; mimeType?: string }
}

export type StatusUpdate = {
  kind: 'status'
  channel: Channel
  externalId: string
  status: 'sent' | 'delivered' | 'read' | 'failed'
  error?: string
}

export type InboundEvent = InboundMessage | StatusUpdate

export type OutboundText = {
  accountId: string
  to: string
  text: string
}

export interface ChannelAdapter {
  channel: Channel
  /** Checks the webhook signature against the raw request body. */
  verifySignature(rawBody: string, signatureHeader: string | undefined): boolean
  parseWebhook(payload: unknown): InboundEvent[]
  sendText(message: OutboundText): Promise<{ externalId: string }>
}
