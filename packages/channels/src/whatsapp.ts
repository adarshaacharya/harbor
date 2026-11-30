import { createHmac, timingSafeEqual } from 'node:crypto'
import { cleanEmoji, type ProductCard, type TemplateComponent } from '@omni/shared'
import { z } from 'zod'
import {
  type ChannelAdapter,
  ChannelError,
  type InboundEvent,
  metaAccountBroken,
  type OutboundCards,
  type OutboundChoices,
  type OutboundMedia,
  type OutboundTemplate,
  type OutboundText,
} from './types.ts'

const media = z.object({
  id: z.string(),
  mime_type: z.string().optional(),
  caption: z.string().optional(),
  filename: z.string().optional(),
})

// With WhatsApp usernames (2026), a customer may hide their number: "from" can be missing and
// "from_user_id" (the business-scoped user ID, BSUID) identifies them instead.
const waMessage = z.object({
  from: z.string().optional(),
  from_user_id: z.string().optional(),
  id: z.string(),
  timestamp: z.string(),
  type: z.string(),
  text: z.object({ body: z.string() }).optional(),
  image: media.optional(),
  audio: media.optional(),
  video: media.optional(),
  document: media.optional(),
  sticker: media.optional(),
  /** A reaction to one of the chat's messages; `emoji` is left out when they take it back. */
  reaction: z.object({ message_id: z.string(), emoji: z.string().optional() }).optional(),
  /** A shared location pin: kept as a map link, which settles a delivery address better than words. */
  location: z
    .object({
      latitude: z.number(),
      longitude: z.number(),
      name: z.string().optional(),
      address: z.string().optional(),
    })
    .optional(),
  /** The click-to-WhatsApp ad they tapped to start the chat. */
  referral: z
    .object({
      source_url: z.string().optional(),
      source_id: z.string().optional(),
      source_type: z.string().optional(),
      headline: z.string().optional(),
      body: z.string().optional(),
    })
    .optional(),
  /** A tap on one of our reply buttons (a product card's "Order this"). */
  interactive: z
    .object({
      type: z.string(),
      button_reply: z.object({ id: z.string(), title: z.string() }).optional(),
      /** A row picked from one of our lists (an artifact step with more than three choices). */
      list_reply: z.object({ id: z.string(), title: z.string() }).optional(),
    })
    .optional(),
})

/** A location pin as text the AI and the team read, with a map link for the rider. */
const locationText = (l: { latitude: number; longitude: number; name?: string; address?: string }) =>
  `Location pin${[l.name, l.address].some(Boolean) ? `: ${[l.name, l.address].filter(Boolean).join(', ')}` : ''} https://www.google.com/maps?q=${l.latitude},${l.longitude}`

const waStatus = z.object({
  id: z.string(),
  status: z.string(),
  errors: z.array(z.object({ title: z.string().optional(), message: z.string().optional() })).optional(),
})

const templateUpdate = z.object({
  event: z.string(),
  message_template_name: z.string(),
  message_template_language: z.string(),
  reason: z.string().nullish(),
})

const waWebhook = z.object({
  object: z.string(),
  entry: z.array(
    z.object({
      changes: z.array(
        z.object({
          field: z.string(),
          value: z.looseObject({
            metadata: z.object({ phone_number_id: z.string(), display_phone_number: z.string().optional() }).optional(),
            contacts: z
              .array(
                z.object({
                  wa_id: z.string().optional(),
                  user_id: z.string().optional(),
                  profile: z.object({ name: z.string().optional(), username: z.string().optional() }).optional(),
                }),
              )
              .optional(),
            messages: z.array(waMessage).optional(),
            statuses: z.array(waStatus).optional(),
          }),
        }),
      ),
    }),
  ),
})

const BODY_MAX = 1024
const CARD_BODY_MAX = 160
/** A reply button's id: the product, and its name so the AI reading the tap knows which one. */
const ORDER_REPLY = 'order:'

/** What the AI reads when a customer taps a card's reply button: the button's words and the product's name. */
function tappedButton(reply: { id: string; title: string }) {
  if (!reply.id.startsWith(ORDER_REPLY)) return reply.title
  const name = reply.id.slice(ORDER_REPLY.length).split(':').slice(1).join(':')
  return name ? `${reply.title}: ${name}` : reply.title
}

/**
 * Product cards as one WhatsApp interactive message: one card is a photo with a button, several are a carousel.
 * The button opens the product's page when every card has one, else it's a reply that asks to order. Words that
 * don't fit the message come back as `rest`, to send after it. Null when a photo has no public link (WhatsApp
 * fetches card photos by link).
 */
export function whatsappCards(cards: ProductCard[], text: string) {
  if (cards.length === 0 || cards.some((c) => !c.imageLink)) return null
  const withLinks = cards.every((c) => c.link)
  const button = (c: ProductCard) => c.button.slice(0, 20)
  const replyId = (c: ProductCard) => `${ORDER_REPLY}${c.productId}:${c.title}`.slice(0, 256)
  // Name and price, then what's in stock and why it was picked, each on its own line when there is one.
  const label = (c: ProductCard) =>
    [`*${c.title}*`, [c.price, c.stock].filter(Boolean).join(' · '), c.why ? `_${c.why}_` : '']
      .filter(Boolean)
      .join('\n')
  const header = (c: ProductCard) => ({ type: 'image', image: { link: c.imageLink } })

  if (cards.length === 1) {
    const [card] = cards as [ProductCard]
    const together = text ? `${label(card)}\n\n${text}` : label(card)
    const fits = together.length <= BODY_MAX
    const body = { text: fits ? together : label(card).slice(0, BODY_MAX) }
    const interactive = withLinks
      ? {
          type: 'cta_url',
          header: header(card),
          body,
          action: { name: 'cta_url', parameters: { display_text: button(card), url: card.link } },
        }
      : {
          type: 'button',
          header: header(card),
          body,
          action: { buttons: [{ type: 'reply', reply: { id: replyId(card), title: button(card) } }] },
        }
    return { interactive, rest: fits ? '' : text }
  }

  const fits = text.length > 0 && text.length <= BODY_MAX
  const interactive = {
    type: 'carousel',
    body: {
      text: fits
        ? text
        : cards
            .map((c) => c.title)
            .join(', ')
            .slice(0, BODY_MAX),
    },
    action: {
      cards: cards.slice(0, 10).map((c, i) => ({
        card_index: i,
        type: 'cta_url',
        header: header(c),
        body: { text: label(c).slice(0, CARD_BODY_MAX) },
        action: withLinks
          ? { name: 'cta_url', parameters: { display_text: button(c), url: c.link } }
          : { buttons: [{ type: 'quick_reply', quick_reply: { id: replyId(c), title: button(c) } }] },
      })),
    },
  }
  return { interactive, rest: fits ? '' : text }
}

/** Business-scoped user IDs look like "US.13491208655302741918"; phone numbers are digits only. */
export const isUserId = (id: string) => /^[A-Z]{2}\./.test(id)

/** A phone number goes in "to"; a business-scoped user ID goes in "recipient". */
const address = (to: string) => (isUserId(to) ? { recipient: to } : { to })

export type WhatsAppConfig = {
  appSecret?: string
  accessToken?: string
  graphVersion?: string
}

export function createWhatsAppAdapter(config: WhatsAppConfig): ChannelAdapter {
  const graphVersion = config.graphVersion ?? 'v25.0'

  return {
    channel: 'whatsapp',

    verifySignature(rawBody, signatureHeader) {
      if (!config.appSecret) return false
      if (!signatureHeader?.startsWith('sha256=')) return false
      const expected = createHmac('sha256', config.appSecret).update(rawBody, 'utf8').digest()
      const received = Buffer.from(signatureHeader.slice('sha256='.length), 'hex')
      return received.length === expected.length && timingSafeEqual(received, expected)
    },

    parseWebhook(payload) {
      const parsed = waWebhook.safeParse(payload)
      if (!parsed.success) return []
      const events: InboundEvent[] = []

      for (const entry of parsed.data.entry) {
        for (const change of entry.changes) {
          if (change.field === 'message_template_status_update') {
            const update = templateUpdate.safeParse(change.value)
            if (update.success) {
              events.push({
                kind: 'template',
                channel: 'whatsapp',
                name: update.data.message_template_name,
                language: update.data.message_template_language,
                status: update.data.event,
                reason: update.data.reason && update.data.reason !== 'NONE' ? update.data.reason : undefined,
              })
            }
            continue
          }
          if (change.field !== 'messages' || !change.value.metadata) continue
          const { metadata, contacts = [], messages = [], statuses = [] } = change.value
          for (const m of messages) {
            const from = m.from ?? m.from_user_id
            if (!from) continue
            const file = m.image ?? m.audio ?? m.video ?? m.document ?? m.sticker
            const contact = contacts.find(
              (c) => (m.from && c.wa_id === m.from) || (m.from_user_id && c.user_id === m.from_user_id),
            )
            events.push({
              kind: 'message',
              channel: 'whatsapp',
              accountId: metadata.phone_number_id,
              accountLabel: metadata.display_phone_number,
              from,
              userId: m.from_user_id ?? contact?.user_id,
              contactName: contact?.profile?.name ?? contact?.profile?.username,
              externalId: m.id,
              timestamp: new Date(Number(m.timestamp) * 1000),
              type: m.type,
              text:
                m.text?.body ??
                file?.caption ??
                (m.location ? locationText(m.location) : undefined) ??
                (m.interactive?.button_reply
                  ? tappedButton(m.interactive.button_reply)
                  : (m.interactive?.list_reply?.title ?? '')),
              replyId: m.interactive?.button_reply?.id ?? m.interactive?.list_reply?.id,
              media: file ? { id: file.id, mimeType: file.mime_type, name: file.filename } : undefined,
              ...(m.reaction && { reactionTo: m.reaction.message_id, emoji: cleanEmoji(m.reaction.emoji) }),
              ...(m.referral && {
                referral: {
                  headline: m.referral.headline,
                  body: m.referral.body,
                  sourceUrl: m.referral.source_url,
                  sourceType: m.referral.source_type,
                  sourceId: m.referral.source_id,
                },
              }),
            })
          }

          for (const s of statuses) {
            if (s.status !== 'sent' && s.status !== 'delivered' && s.status !== 'read' && s.status !== 'failed') {
              continue
            }
            events.push({
              kind: 'status',
              channel: 'whatsapp',
              externalId: s.id,
              status: s.status,
              error: s.errors?.map((e) => e.message ?? e.title).join('; '),
            })
          }
        }
      }
      return events
    },

    sendText: ({ accountId, to, text }: OutboundText) =>
      sendMessage(accountId, { ...address(to), type: 'text', text: { preview_url: false, body: text } }),

    // Files are uploaded to Meta first and sent by id, so they work even when this server is not public.
    async sendMedia({ accountId, to, type, file, caption }: OutboundMedia) {
      const form = new FormData()
      form.append('messaging_product', 'whatsapp')
      form.append('type', file.mimeType)
      form.append(
        'file',
        new Blob([file.bytes as Uint8Array<ArrayBuffer>], { type: file.mimeType }),
        file.name ?? 'file',
      )
      const uploaded = await graph<{ id?: string }>(`${accountId}/media`, { method: 'POST', body: form })
      if (!uploaded.id) throw new Error('WhatsApp media upload returned no id')
      const body =
        type === 'document'
          ? { id: uploaded.id, caption, filename: file.name }
          : type === 'audio'
            ? { id: uploaded.id }
            : { id: uploaded.id, caption }
      return sendMessage(accountId, { ...address(to), type, [type]: body })
    },

    async sendCards({ accountId, to, text, cards }: OutboundCards) {
      const message = whatsappCards(cards, text)
      if (!message) return null
      const sent = await sendMessage(accountId, {
        ...address(to),
        type: 'interactive',
        interactive: message.interactive,
      })
      if (!message.rest) return sent
      return sendMessage(accountId, { ...address(to), type: 'text', text: { preview_url: false, body: message.rest } })
    },

    // Up to three choices are reply buttons (20 characters each); more are a list that opens a sheet (10 rows).
    sendChoices: ({ accountId, to, text, choices }: OutboundChoices) =>
      sendMessage(accountId, {
        ...address(to),
        type: 'interactive',
        interactive:
          choices.length <= 3
            ? {
                type: 'button',
                body: { text: text.slice(0, BODY_MAX) },
                action: {
                  buttons: choices.map((c) => ({
                    type: 'reply',
                    reply: { id: c.id.slice(0, 256), title: c.label.slice(0, 20) },
                  })),
                },
              }
            : {
                type: 'list',
                body: { text: text.slice(0, BODY_MAX) },
                action: {
                  button: 'Choose',
                  sections: [
                    {
                      rows: choices.slice(0, 10).map((c) => ({ id: c.id.slice(0, 200), title: c.label.slice(0, 24) })),
                    },
                  ],
                },
              },
      }),

    sendTemplate: ({ accountId, to, name, language, params }: OutboundTemplate) =>
      sendMessage(accountId, {
        ...address(to),
        type: 'template',
        template: {
          name,
          language: { code: language },
          components: [
            ...(params.header.length ? [{ type: 'header', parameters: params.header.map(asText) }] : []),
            ...(params.body.length ? [{ type: 'body', parameters: params.body.map(asText) }] : []),
            ...(params.button?.length
              ? [{ type: 'button', sub_type: 'url', index: '0', parameters: params.button.map(asText) }]
              : []),
          ],
        },
      }),

    async downloadMedia(mediaId, maxBytes) {
      const info = await graph<{ url?: string; mime_type?: string; file_size?: number }>(mediaId)
      if (!info.url) throw new Error('WhatsApp media has no download url')
      if (info.file_size && info.file_size > maxBytes) throw new Error(`file is ${info.file_size} bytes`)
      const res = await fetch(info.url, { headers: { Authorization: `Bearer ${token()}` } })
      if (!res.ok) throw new Error(`WhatsApp media download failed (${res.status})`)
      const bytes = new Uint8Array(await res.arrayBuffer())
      if (bytes.byteLength > maxBytes) throw new Error(`file is ${bytes.byteLength} bytes`)
      return { bytes, mimeType: info.mime_type ?? res.headers.get('content-type') ?? 'application/octet-stream' }
    },
  }

  function asText(text: string) {
    return { type: 'text', text }
  }

  function token() {
    if (!config.accessToken) throw new ChannelError('WhatsApp access token is not configured', true)
    return config.accessToken
  }

  async function graph<T>(path: string, init: RequestInit = {}): Promise<T> {
    const res = await fetch(`https://graph.facebook.com/${graphVersion}/${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${token()}`, ...init.headers },
    })
    const body = (await res.json().catch(() => ({}))) as T & { error?: { message?: string; code?: number } }
    if (!res.ok) {
      // 4xx means WhatsApp refused this message (bad number, closed window, unknown template); retrying won't help.
      const permanent = res.status >= 400 && res.status < 500 && res.status !== 429
      throw new ChannelError(
        `WhatsApp: ${body.error?.message ?? `request failed (${res.status})`}`,
        permanent,
        metaAccountBroken(body.error?.code),
      )
    }
    return body
  }

  async function sendMessage(accountId: string, message: Record<string, unknown>) {
    const body = await graph<{ messages?: { id: string }[] }>(`${accountId}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', ...message }),
    })
    const externalId = body.messages?.[0]?.id
    if (!externalId) throw new Error('WhatsApp send returned no message id')
    return { externalId }
  }
}

export type RemoteTemplate = {
  id: string
  name: string
  language: string
  category: string
  status: string
  components: TemplateComponent[]
  rejectedReason: string | null
}

type GraphTemplate = Omit<RemoteTemplate, 'rejectedReason'> & { rejected_reason?: string }

/**
 * Template management on the WhatsApp Business Account (not the phone number), used by settings.
 * Separate from the adapter because it needs the account id and only runs on the server.
 */
export function createWhatsAppTemplates(config: WhatsAppConfig & { businessAccountId?: string }) {
  const graphVersion = config.graphVersion ?? 'v25.0'

  async function graph<T>(path: string, init: RequestInit = {}): Promise<T> {
    if (!config.accessToken || !config.businessAccountId) {
      throw new Error('Connect WhatsApp first: add its access token and business account ID in Settings → Channels')
    }
    const url = path.startsWith('https://') ? path : `https://graph.facebook.com/${graphVersion}/${path}`
    const res = await fetch(url, {
      ...init,
      headers: { Authorization: `Bearer ${config.accessToken}`, ...init.headers },
    })
    const body = (await res.json().catch(() => ({}))) as T & { error?: { message?: string; error_user_msg?: string } }
    if (!res.ok) {
      const reason = body.error?.error_user_msg ?? body.error?.message ?? 'unknown error'
      throw new Error(`WhatsApp said: ${reason}`)
    }
    return body
  }

  const toRemote = (t: GraphTemplate): RemoteTemplate => ({
    id: t.id,
    name: t.name,
    language: t.language,
    category: t.category,
    status: t.status,
    components: t.components ?? [],
    rejectedReason: t.rejected_reason && t.rejected_reason !== 'NONE' ? t.rejected_reason : null,
  })

  return {
    configured: Boolean(config.accessToken && config.businessAccountId),

    /** Every template on the account, following Meta's paging. */
    async list() {
      const all: RemoteTemplate[] = []
      let next: string | undefined =
        `${config.businessAccountId}/message_templates?fields=id,name,language,category,status,components,rejected_reason&limit=100`
      while (next) {
        const page: { data: GraphTemplate[]; paging?: { next?: string } } = await graph(next)
        all.push(...page.data.map(toRemote))
        next = page.paging?.next
      }
      return all
    },

    async create(template: { name: string; language: string; category: string; components: unknown[] }) {
      return graph<{ id: string; status: string; category: string }>(`${config.businessAccountId}/message_templates`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(template),
      })
    },

    /** Deletes every language of a template, as Meta does when deleting by name. */
    async remove(name: string) {
      await graph(`${config.businessAccountId}/message_templates?name=${encodeURIComponent(name)}`, {
        method: 'DELETE',
      })
    },
  }
}
