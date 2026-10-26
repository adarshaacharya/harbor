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
  /** A file still held by the channel; the worker downloads and stores it. */
  media?: { id: string; mimeType?: string; name?: string }
  /** Photos already stored under /uploads (the website widget uploads them first). */
  images?: string[]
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

export type OutboundMedia = {
  accountId: string
  to: string
  type: 'image' | 'document'
  file: { bytes: Uint8Array; mimeType: string; name?: string }
  caption?: string
}

export type DownloadedMedia = { bytes: Uint8Array; mimeType: string }

export interface ChannelAdapter {
  channel: Channel
  /** Checks the webhook signature against the raw request body. */
  verifySignature(rawBody: string, signatureHeader: string | undefined): boolean
  parseWebhook(payload: unknown): InboundEvent[]
  sendText(message: OutboundText): Promise<{ externalId: string }>
  /** Channels that deliver files themselves. Without it, files are stored and read by the client (widget). */
  sendMedia?(message: OutboundMedia): Promise<{ externalId: string }>
  /** Channels that hold inbound files until we fetch them. */
  downloadMedia?(mediaId: string, maxBytes: number): Promise<DownloadedMedia>
}
