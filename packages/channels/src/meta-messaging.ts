import { createHmac, timingSafeEqual } from 'node:crypto'
import { cleanEmoji } from '@omni/shared'
import { z } from 'zod'
import {
  type ChannelAdapter,
  ChannelError,
  type InboundComment,
  type InboundEvent,
  metaAccountBroken,
  type OutboundChoices,
  type OutboundMedia,
  type OutboundText,
} from './types.ts'

const attachment = z.object({
  type: z.string(),
  payload: z
    .looseObject({
      url: z.string().optional(),
      /** A shared post or reel: its caption. */
      title: z.string().optional(),
      ig_post_media_id: z.string().optional(),
      reel_video_id: z.string().optional(),
      /** Messenger stickers (type `sticker`; `image` before September 2026). */
      sticker_id: z.union([z.number(), z.string()]).optional(),
    })
    .nullish(),
})

const messagingEvent = z.object({
  sender: z.object({ id: z.string() }),
  recipient: z.object({ id: z.string() }),
  timestamp: z.number(),
  message: z
    .object({
      mid: z.string(),
      text: z.string().optional(),
      is_echo: z.boolean().optional(),
      /** A quick reply they tapped (an artifact step): its payload is our choice id. */
      quick_reply: z.object({ payload: z.string() }).optional(),
      attachments: z.array(attachment).optional(),
      /** Instagram: a reply to the shop's story says which one. */
      reply_to: z
        .object({ story: z.object({ url: z.string().optional(), id: z.string().optional() }).optional() })
        .optional(),
    })
    .optional(),
  /** A reaction to one of the chat's messages (`mid`); "unreact" comes without the emoji. */
  reaction: z.object({ mid: z.string(), action: z.string().optional(), emoji: z.string().optional() }).optional(),
  delivery: z.object({ mids: z.array(z.string()).optional() }).optional(),
  read: z.object({ watermark: z.number() }).optional(),
})

// Comment events arrive as "changes": Instagram's field "comments", a Page's field "feed".
const change = z.object({ field: z.string(), value: z.looseObject({}) })
const instagramComment = z.object({
  id: z.string(),
  text: z.string().default(''),
  from: z.object({ id: z.string(), username: z.string().optional() }),
  media: z.object({ id: z.string() }),
  parent_id: z.string().optional(),
})
const pageComment = z.object({
  item: z.literal('comment'),
  verb: z.literal('add'),
  comment_id: z.string(),
  post_id: z.string(),
  message: z.string().default(''),
  from: z.object({ id: z.string(), name: z.string().optional() }),
  parent_id: z.string().optional(),
  created_time: z.number().optional(),
})

const webhook = z.object({
  object: z.string(),
  entry: z.array(
    z.object({
      id: z.string(),
      time: z.number().optional(),
      messaging: z.array(messagingEvent).optional(),
      changes: z.array(change).optional(),
    }),
  ),
})

export type MetaMessagingConfig = {
  appSecret?: string
  /** A Page access token (Messenger), or the token for the Instagram account. */
  accessToken?: string
  graphVersion?: string
  /** Public address of this server; Messenger and Instagram fetch outgoing photos from it. */
  publicUrl?: string
}

const fileType = { image: 'image', sticker: 'sticker', video: 'video', audio: 'audio', file: 'document' } as const
/** Messenger's Like thumb in its three sizes: the one sticker whose meaning is known. */
const LIKE_STICKERS = new Set(['369239263222822', '369239343222814', '369239383222810'])

type Entry = z.infer<typeof webhook>['entry'][number]

function parseComment(entry: Entry, c: z.infer<typeof change>): InboundComment | undefined {
  const at = (seconds?: number) => new Date((seconds ?? entry.time ?? Date.now() / 1000) * 1000)
  if (c.field === 'comments') {
    const v = instagramComment.safeParse(c.value)
    if (!v.success) return undefined
    return {
      kind: 'comment',
      channel: 'instagram',
      accountId: entry.id,
      commentId: v.data.id,
      postId: v.data.media.id,
      parentId: v.data.parent_id,
      from: v.data.from.id,
      fromName: v.data.from.username,
      text: v.data.text,
      timestamp: at(),
    }
  }
  if (c.field === 'feed') {
    const v = pageComment.safeParse(c.value)
    if (!v.success) return undefined
    return {
      kind: 'comment',
      channel: 'messenger',
      accountId: entry.id,
      commentId: v.data.comment_id,
      postId: v.data.post_id,
      // A Page's top-level comments name the post as their parent.
      parentId: v.data.parent_id && v.data.parent_id !== v.data.post_id ? v.data.parent_id : undefined,
      from: v.data.from.id,
      fromName: v.data.from.name,
      text: v.data.message,
      timestamp: at(v.data.created_time),
    }
  }
  return undefined
}

/**
 * Messenger and Instagram Direct share Meta's Messenger Platform: the same webhook events
 * (object "page" or "instagram") and the same Send API, addressed through the Page or Instagram account.
 */
export function createMetaMessagingAdapter(
  channel: 'messenger' | 'instagram',
  config: MetaMessagingConfig,
): ChannelAdapter {
  const graphVersion = config.graphVersion ?? 'v25.0'
  const object = channel === 'messenger' ? 'page' : 'instagram'

  function token() {
    if (!config.accessToken) {
      const name = channel === 'messenger' ? 'Facebook Page' : 'Instagram account'
      throw new ChannelError(`No access token for this ${name}: add it in Settings → Channels`, true)
    }
    return config.accessToken
  }

  async function graph<T>(path: string, init: RequestInit = {}): Promise<T> {
    const res = await fetch(`https://graph.facebook.com/${graphVersion}/${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${token()}`, ...init.headers },
    })
    const body = (await res.json().catch(() => ({}))) as T & { error?: { message?: string; code?: number } }
    if (!res.ok) {
      const permanent = res.status >= 400 && res.status < 500 && res.status !== 429
      const label = channel === 'messenger' ? 'Messenger' : 'Instagram'
      throw new ChannelError(
        `${label}: ${body.error?.message ?? `request failed (${res.status})`}`,
        permanent,
        metaAccountBroken(body.error?.code),
      )
    }
    return body
  }

  async function send(accountId: string, to: string, message: Record<string, unknown>) {
    const body = await graph<{ message_id?: string }>(`${accountId}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ recipient: { id: to }, messaging_type: 'RESPONSE', message }),
    })
    if (!body.message_id) throw new Error(`${channel} send returned no message id`)
    return { externalId: body.message_id }
  }

  return {
    channel,

    verifySignature(rawBody, signatureHeader) {
      if (!config.appSecret || !signatureHeader?.startsWith('sha256=')) return false
      const expected = createHmac('sha256', config.appSecret).update(rawBody, 'utf8').digest()
      const received = Buffer.from(signatureHeader.slice('sha256='.length), 'hex')
      return received.length === expected.length && timingSafeEqual(received, expected)
    },

    parseWebhook(payload) {
      const parsed = webhook.safeParse(payload)
      if (!parsed.success || parsed.data.object !== object) return []
      const events: InboundEvent[] = []
      for (const entry of parsed.data.entry) {
        for (const e of entry.messaging ?? []) {
          // Echoes are the business's own sends (from here or Meta's apps); our copies are already stored.
          if (e.message && !e.message.is_echo) {
            const file = e.message.attachments?.find((a) => a.payload?.url && a.type in fileType)
            // Instagram: a post or reel the customer shared from the app (`share` is the old name for `ig_post`).
            const found = (type: string) => e.message?.attachments?.find((a) => a.type === type)
            const post = found('ig_post') ?? found('share')
            const reel = found('ig_reel') ?? found('reel')
            const shared = post ?? reel
            // Instagram stories: a reply to the shop's story, or the shop tagged in the customer's own story.
            const story = e.message.reply_to?.story
            const mention = e.message.attachments?.find((a) => a.type === 'story_mention')
            const referral = story
              ? { sourceType: 'story', sourceUrl: story.url, sourceId: story.id }
              : mention
                ? { sourceType: 'story_mention', sourceUrl: mention.payload?.url }
                : undefined
            const sticker = file?.payload?.sticker_id === undefined ? undefined : String(file.payload.sticker_id)
            events.push({
              kind: 'message',
              channel,
              accountId: e.recipient.id,
              accountLabel: channel === 'messenger' ? 'Messenger' : 'Instagram',
              from: e.sender.id,
              externalId: e.message.mid,
              timestamp: new Date(e.timestamp),
              type: post
                ? 'post'
                : reel
                  ? 'reel'
                  : sticker
                    ? 'sticker'
                    : file
                      ? fileType[file.type as keyof typeof fileType]
                      : 'text',
              text: e.message.text ?? '',
              ...(e.message.quick_reply && { replyId: e.message.quick_reply.payload }),
              ...(sticker && LIKE_STICKERS.has(sticker) && { emoji: '👍' }),
              // The CDN link expires, so the worker downloads it right away.
              media: (shared ?? file)?.payload?.url ? { id: (shared ?? file)?.payload?.url as string } : undefined,
              ...(shared && {
                shared: {
                  caption: shared.payload?.title,
                  mediaId: shared.payload?.ig_post_media_id ?? shared.payload?.reel_video_id,
                },
              }),
              ...(referral && { referral }),
            })
          }
          // A reaction has no id of its own: who reacted to which message, and when, makes one. The account's own
          // reactions stay out.
          if (e.reaction && e.sender.id !== entry.id) {
            events.push({
              kind: 'message',
              channel,
              accountId: e.recipient.id,
              accountLabel: channel === 'messenger' ? 'Messenger' : 'Instagram',
              from: e.sender.id,
              externalId: `reaction:${e.reaction.mid}:${e.sender.id}:${e.timestamp}`,
              timestamp: new Date(e.timestamp),
              type: 'reaction',
              text: '',
              reactionTo: e.reaction.mid,
              ...(e.reaction.action !== 'unreact' && { emoji: cleanEmoji(e.reaction.emoji) }),
            })
          }
          for (const mid of e.delivery?.mids ?? []) {
            events.push({ kind: 'status', channel, externalId: mid, status: 'delivered' })
          }
          if (e.read) events.push({ kind: 'read', channel, from: e.sender.id, watermark: new Date(e.read.watermark) })
        }
        for (const c of entry.changes ?? []) {
          const comment = parseComment(entry, c)
          // The account's own comments (including our public replies) never trigger anything.
          if (comment && comment.from !== entry.id) events.push(comment)
        }
      }
      return events
    },

    async sendPrivateReply({ accountId, commentId, text }) {
      const body = await graph<{ message_id?: string; recipient_id?: string }>(`${accountId}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ recipient: { comment_id: commentId }, message: { text } }),
      })
      if (!body.message_id) throw new Error(`${channel} private reply returned no message id`)
      return { externalId: body.message_id, recipientId: body.recipient_id }
    },

    async replyToComment({ commentId, text }) {
      // Instagram answers under a comment with /replies, Facebook with /comments.
      const path = channel === 'instagram' ? `${commentId}/replies` : `${commentId}/comments`
      const body = await graph<{ id?: string }>(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: text }),
      })
      return { externalId: body.id ?? '' }
    },

    async hideComment({ commentId, hidden }) {
      // Instagram takes `hide`, a Facebook Page comment `is_hidden`.
      const field = channel === 'instagram' ? 'hide' : 'is_hidden'
      await graph(`${commentId}?${field}=${hidden}`, { method: 'POST' })
    },

    async listPosts(accountId, limit) {
      if (channel === 'instagram') {
        const { data = [] } = await graph<{
          data?: {
            id: string
            caption?: string
            media_url?: string
            thumbnail_url?: string
            permalink?: string
            timestamp?: string
          }[]
        }>(`${accountId}/media?fields=id,caption,media_url,thumbnail_url,permalink,timestamp&limit=${limit}`)
        return data.map((p) => ({
          id: p.id,
          caption: p.caption ?? '',
          image: p.thumbnail_url ?? p.media_url ?? null,
          permalink: p.permalink ?? null,
          createdAt: p.timestamp ?? null,
        }))
      }
      const { data = [] } = await graph<{
        data?: { id: string; message?: string; full_picture?: string; permalink_url?: string; created_time?: string }[]
      }>(`${accountId}/posts?fields=id,message,full_picture,permalink_url,created_time&limit=${limit}`)
      return data.map((p) => ({
        id: p.id,
        caption: p.message ?? '',
        image: p.full_picture ?? null,
        permalink: p.permalink_url ?? null,
        createdAt: p.created_time ?? null,
      }))
    },

    sendText: ({ accountId, to, text }: OutboundText) => send(accountId, to, { text }),

    // Quick replies under the message: up to 13, each 20 characters; the tap comes back with its payload.
    sendChoices: ({ accountId, to, text, choices }: OutboundChoices) =>
      send(accountId, to, {
        text: text.slice(0, 1000),
        quick_replies: choices
          .slice(0, 13)
          .map((c) => ({ content_type: 'text', title: c.label.slice(0, 20), payload: c.id.slice(0, 1000) })),
      }),

    async sendMedia({ accountId, to, type, file, path, caption }: OutboundMedia) {
      const kind = type === 'document' ? 'file' : type
      let sent: { externalId: string }
      if (channel === 'messenger') {
        // Messenger takes the file itself, so this works before the server is public.
        const form = new FormData()
        form.append('recipient', JSON.stringify({ id: to }))
        form.append('messaging_type', 'RESPONSE')
        form.append('message', JSON.stringify({ attachment: { type: kind, payload: { is_reusable: false } } }))
        form.append(
          'filedata',
          new Blob([file.bytes as Uint8Array<ArrayBuffer>], { type: file.mimeType }),
          file.name ?? 'file',
        )
        const body = await graph<{ message_id?: string }>(`${accountId}/messages`, { method: 'POST', body: form })
        if (!body.message_id) throw new Error('messenger send returned no message id')
        sent = { externalId: body.message_id }
      } else {
        // Instagram only fetches attachments from a link, so the photo must be reachable from the internet.
        const base = config.publicUrl?.replace(/\/$/, '')
        if (!base || /\/\/(localhost|127\.|\[::1\])/.test(base)) {
          throw new ChannelError('Instagram needs PUBLIC_URL set to a public address to send photos', true)
        }
        sent = await send(accountId, to, { attachment: { type: kind, payload: { url: `${base}${path}` } } })
      }
      // Neither platform has captions; the text follows as its own message.
      if (caption) sent = await send(accountId, to, { text: caption })
      return sent
    },

    async lookupName(userId) {
      const fields = channel === 'messenger' ? 'first_name,last_name' : 'name,username'
      const profile = await graph<{ first_name?: string; last_name?: string; name?: string; username?: string }>(
        `${userId}?fields=${fields}`,
      ).catch(() => undefined)
      if (!profile) return undefined
      return [profile.first_name, profile.last_name].filter(Boolean).join(' ') || profile.name || profile.username
    },

    async downloadMedia(url, maxBytes) {
      const res = await fetch(url)
      if (!res.ok) throw new Error(`${channel} media download failed (${res.status})`)
      const bytes = new Uint8Array(await res.arrayBuffer())
      if (bytes.byteLength > maxBytes) throw new Error(`file is ${bytes.byteLength} bytes`)
      return { bytes, mimeType: res.headers.get('content-type') ?? 'application/octet-stream' }
    },
  }
}
