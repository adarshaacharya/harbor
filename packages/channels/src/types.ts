import type { AdReferral, Attachment, Channel, EmailMeta, ProductCard, SocialPost } from '@omni/shared'

export type { SocialPost }

/** A send that failed. Permanent failures (bad setup, rejected by the channel) are not worth retrying. */
export class ChannelError extends Error {
  constructor(
    message: string,
    readonly permanent: boolean,
    /** The account itself can't send (expired token, missing permission, restricted): every message would fail. */
    readonly accountBroken = false,
  ) {
    super(message)
  }
}

/**
 * Meta error codes that mean the whole account or token is broken rather than one message: expired or invalid
 * token (0, 190), missing permission (3, 10, 200–299, 131005), restricted or disabled account (368, 131031) and
 * billing (131042). From developers.facebook.com/docs/whatsapp/cloud-api/support/error-codes.
 */
export const metaAccountBroken = (code: number | undefined) =>
  code !== undefined && ([0, 190, 3, 10, 131005, 368, 131031, 131042].includes(code) || (code >= 200 && code <= 299))

export type InboundMessage = {
  kind: 'message'
  channel: Channel
  /** Channel-side account the message was sent to (e.g. WhatsApp phone_number_id). */
  accountId: string
  /** Display label for the account, used when auto-creating an inbox. */
  accountLabel?: string
  /** Channel-side sender id (e.g. wa_id), or WhatsApp's business-scoped user ID when the number is hidden. */
  from: string
  /** WhatsApp only: the business-scoped user ID, kept as a second identity so either finds the customer. */
  userId?: string
  contactName?: string
  /** Details the customer gave themselves (the website chat's ask-first form), kept where the profile has none. */
  contactEmail?: string
  contactPhone?: string
  externalId: string
  timestamp: Date
  type: string
  text: string
  /** A file still held by the channel; the worker downloads and stores it. */
  media?: { id: string; mimeType?: string; name?: string }
  /** Photos already stored under /uploads (the website widget uploads them first). */
  images?: string[]
  /** Files already stored under /uploads, of any type (email attachments). */
  files?: Attachment[]
  /** Email only: headers for threading replies. */
  email?: EmailMeta
  /** WhatsApp: the ad they tapped to start this chat. */
  referral?: AdReferral
  /** Instagram: a post or reel they shared from the app (type 'post' or 'reel'); its picture or video is `media`. */
  shared?: { caption?: string; mediaId?: string }
  /** Stickers and reactions: the emoji, when the channel gives one (cleanEmoji). A reaction without one was taken back. */
  emoji?: string
  /** A reaction (type 'reaction') to the message with this id on the channel. */
  reactionTo?: string
  /** The id of the reply button, list row or quick reply they tapped (`text` holds its words). */
  replyId?: string
}

export type StatusUpdate = {
  kind: 'status'
  channel: Channel
  externalId: string
  status: 'sent' | 'delivered' | 'read' | 'failed'
  error?: string
}

/** Meta approved, rejected or paused a template. */
export type TemplateStatusUpdate = {
  kind: 'template'
  channel: Channel
  name: string
  language: string
  status: string
  reason?: string
}

/** Messenger and Instagram report reads as "everything up to this time", not per message. */
export type ReadUpTo = {
  kind: 'read'
  channel: Channel
  /** The customer who read. */
  from: string
  watermark: Date
}

/** Someone commented on one of the account's posts (Instagram) or Page posts (Facebook). */
export type InboundComment = {
  kind: 'comment'
  channel: 'instagram' | 'messenger'
  accountId: string
  commentId: string
  postId: string
  /** Set when the comment answers another comment. */
  parentId?: string
  from: string
  fromName?: string
  text: string
  timestamp: Date
}

export type InboundEvent = InboundMessage | StatusUpdate | TemplateStatusUpdate | ReadUpTo | InboundComment

export type OutboundText = {
  accountId: string
  to: string
  text: string
}

export type OutboundMedia = {
  accountId: string
  to: string
  type: 'image' | 'audio' | 'video' | 'document'
  file: { bytes: Uint8Array; mimeType: string; name?: string }
  /** Where the file is served, e.g. "/uploads/ab12.jpg", for channels that fetch it by link. */
  path: string
  caption?: string
}

/** The AI's reply with product cards: the cards and the words that go with them. */
export type OutboundCards = {
  accountId: string
  to: string
  text: string
  cards: ProductCard[]
}

/** A question with choices to tap (an artifact step): reply buttons, a list or quick replies, as the channel has. */
export type OutboundChoices = {
  accountId: string
  to: string
  text: string
  /** `id` comes back as the tap's `replyId`. */
  choices: { id: string; label: string }[]
}

export type OutboundTemplate = {
  accountId: string
  to: string
  name: string
  language: string
  /** button: the text for a URL or copy-code button's {{1}} (a one-time code goes in the body and here). */
  params: { header: string[]; body: string[]; button?: string[] }
}

/** One email with everything in it: text, files and the headers that keep it in the customer's thread. */
export type OutboundEmail = {
  accountId: string
  to: string
  text: string
  subject: string
  inReplyTo?: string
  references?: string[]
  files: { bytes: Uint8Array; mimeType: string; name?: string }[]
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
  /**
   * Product cards with their buttons, for channels that show them. Null when these cards can't be shown (no
   * public photo link): the caller sends the photos and text instead.
   */
  sendCards?(message: OutboundCards): Promise<{ externalId: string } | null>
  /** A question with choices to tap; channels without it get the choices written out to reply with. */
  sendChoices?(message: OutboundChoices): Promise<{ externalId: string }>
  /** Pre-approved messages, the only kind allowed once the 24-hour window has closed. */
  sendTemplate?(message: OutboundTemplate): Promise<{ externalId: string }>
  /** The customer's display name, for channels whose webhooks do not include it. */
  lookupName?(userId: string): Promise<string | undefined>
  /** Email sends text and files together in one message, threaded to the customer's last email. */
  sendEmail?(message: OutboundEmail): Promise<{ externalId: string }>
  /**
   * Instagram and Facebook: one DM to someone who commented, allowed once per comment within 7 days.
   * `recipientId` is their messaging id, for linking the chat that follows.
   */
  sendPrivateReply?(message: { accountId: string; commentId: string; text: string }): Promise<{
    externalId: string
    recipientId?: string
  }>
  /** A public answer under the comment, e.g. "Sent you a DM". */
  replyToComment?(message: { commentId: string; text: string }): Promise<{ externalId: string }>
  /** Hides a comment from everyone but its writer and their friends (Meta's hide), or shows it again. */
  hideComment?(message: { commentId: string; hidden: boolean }): Promise<void>
  /** The account's latest posts, for choosing which post a rule watches. */
  listPosts?(accountId: string, limit: number): Promise<SocialPost[]>
  /** Channels that hold inbound files until we fetch them. */
  downloadMedia?(mediaId: string, maxBytes: number): Promise<DownloadedMedia>
}
