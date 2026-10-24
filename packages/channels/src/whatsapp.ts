import { createHmac, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import type { ChannelAdapter, InboundEvent, OutboundText } from './types.ts'

const media = z.object({ id: z.string(), mime_type: z.string().optional(), caption: z.string().optional() })

const waMessage = z.object({
  from: z.string(),
  id: z.string(),
  timestamp: z.string(),
  type: z.string(),
  text: z.object({ body: z.string() }).optional(),
  image: media.optional(),
  audio: media.optional(),
  video: media.optional(),
  document: media.optional(),
  sticker: media.optional(),
})

const waStatus = z.object({
  id: z.string(),
  status: z.string(),
  errors: z.array(z.object({ title: z.string().optional(), message: z.string().optional() })).optional(),
})

const waWebhook = z.object({
  object: z.string(),
  entry: z.array(
    z.object({
      changes: z.array(
        z.object({
          field: z.string(),
          value: z.object({
            metadata: z.object({ phone_number_id: z.string(), display_phone_number: z.string().optional() }),
            contacts: z
              .array(z.object({ wa_id: z.string(), profile: z.object({ name: z.string() }).optional() }))
              .optional(),
            messages: z.array(waMessage).optional(),
            statuses: z.array(waStatus).optional(),
          }),
        }),
      ),
    }),
  ),
})

export type WhatsAppConfig = {
  appSecret?: string
  accessToken?: string
  graphVersion?: string
}

export function createWhatsAppAdapter(config: WhatsAppConfig): ChannelAdapter {
  const graphVersion = config.graphVersion ?? 'v23.0'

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
          if (change.field !== 'messages') continue
          const { metadata, contacts = [], messages = [], statuses = [] } = change.value
          const names = new Map(contacts.map((c) => [c.wa_id, c.profile?.name]))

          for (const m of messages) {
            const file = m.image ?? m.audio ?? m.video ?? m.document ?? m.sticker
            events.push({
              kind: 'message',
              channel: 'whatsapp',
              accountId: metadata.phone_number_id,
              accountLabel: metadata.display_phone_number,
              from: m.from,
              contactName: names.get(m.from),
              externalId: m.id,
              timestamp: new Date(Number(m.timestamp) * 1000),
              type: m.type,
              text: m.text?.body ?? file?.caption ?? '',
              media: file ? { id: file.id, mimeType: file.mime_type } : undefined,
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

    async sendText({ accountId, to, text }: OutboundText) {
      if (!config.accessToken) throw new Error('WhatsApp access token is not configured')
      const res = await fetch(`https://graph.facebook.com/${graphVersion}/${accountId}/messages`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${config.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to,
          type: 'text',
          text: { preview_url: false, body: text },
        }),
      })
      const body = (await res.json().catch(() => ({}))) as {
        messages?: { id: string }[]
        error?: { message?: string }
      }
      if (!res.ok) {
        throw new Error(`WhatsApp send failed (${res.status}): ${body.error?.message ?? 'unknown error'}`)
      }
      const externalId = body.messages?.[0]?.id
      if (!externalId) throw new Error('WhatsApp send returned no message id')
      return { externalId }
    },
  }
}
