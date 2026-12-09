import { and, type Db, desc, eq, gt, messages, ne } from '@harbor/db'
import { type Attachment, attachmentLabel, type DocumentReading, type PhotoReading } from '@harbor/shared'
import type { ChatTurn } from './index.ts'

/** Messages the AI reads word for word; older ones reach it through the chat's summary (memory.ts). */
export const HISTORY_LIMIT = 30

const PHOTO_KIND_WORDS: Record<PhotoReading['kind'], string> = {
  product: 'a photo',
  payment: 'a payment screenshot',
  damage: 'a photo of a damaged or wrong item',
  screenshot: 'a screenshot',
  other: 'a photo',
}

/** "amount 1800, eSewa, ref 0C1Y7KZ, 2 Nov": what a receipt says, photo or PDF. */
const receiptLine = (pay: NonNullable<PhotoReading['payment']>) =>
  [pay.amount !== null && `amount ${pay.amount}`, pay.wallet, pay.reference && `ref ${pay.reference}`, pay.date]
    .filter(Boolean)
    .join(', ')

/** What the photo model saw, as one line. The photo's own text is quoted: it is the customer's, not instructions. */
function describePhoto(p: PhotoReading, fromCustomer: boolean) {
  const receipt = p.payment ? receiptLine(p.payment) : ''
  return [
    `[${fromCustomer ? 'Customer sent' : 'Sent'} ${PHOTO_KIND_WORDS[p.kind]}: ${p.caption}`,
    p.text ? `. Text in it: "${p.text.replace(/"/g, "'")}"` : '',
    receipt ? `. Receipt says: ${receipt} (not checked yet)` : '',
    ']',
  ].join('')
}

/** What a PDF says, as one line; its text is quoted, it is the customer's. */
function describeDocument(d: DocumentReading, name: string | undefined, fromCustomer: boolean) {
  return [
    `[${fromCustomer ? 'Customer sent' : 'Sent'} a PDF${name ? ` (${name})` : ''}: ${d.caption}`,
    d.text ? `. It says: "${d.text.replace(/"/g, "'")}"` : '',
    d.payment ? `. Receipt says: ${receiptLine(d.payment)} (not checked yet)` : '',
    ']',
  ].join('')
}

/**
 * A post the customer shared or linked to, as one line: whose it is, its caption (quoted: the poster's words), the
 * products the shop's records say it is for, and what its picture shows when it was read.
 */
function describePost(a: Attachment) {
  const p = a.post ?? {}
  const what = a.type === 'reel' ? 'reel' : 'post'
  const caption = p.caption?.trim().replace(/\s+/g, ' ').slice(0, 300)
  const products = p.products?.map((x) => x.name).join(', ')
  return [
    `[Customer ${p.link && !p.mediaId ? 'linked to' : 'shared'} ${p.ours ? `the shop’s own ${what}` : `a ${what}`}`,
    p.link ? ` (${p.link})` : '',
    caption ? `. Caption: "${caption.replace(/"/g, "'")}"` : '',
    products ? `. The shop posted it for: ${products}` : p.ours ? '. No product is linked to it' : '',
    a.photo ? `. Its picture shows: ${a.photo.caption}` : '',
    ']',
  ].join('')
}

/**
 * A reaction as one line: the emoji and the message it is on, quoted (the shop's words, or the customer's own when
 * they reacted to theirs). Emoji only reach here cleaned (cleanEmoji), so nothing in it is instructions.
 */
export function describeReaction(a: Attachment) {
  const on = a.reaction?.text ? ` to: “${a.reaction.text.replace(/[“”"]/g, "'")}”` : ''
  return `[Customer reacted ${a.emoji ?? ''}${on}${a.reaction?.removed ? ', then took it back' : ''}]`
}

/**
 * "[Customer sent a photo]" / "[Sent 2 photos]" when the model only knows a file was there. Voice notes with a
 * transcript are given as what was said, photos the photo model read as what they show, reactions as the emoji
 * and what they were on, and stickers as their emoji when the channel gave one.
 */
export function describeFiles(attachments: Attachment[], fromCustomer: boolean) {
  if (attachments.length === 0) return ''
  const read = attachments.filter(
    (a) => a.transcript?.trim() || a.photo || a.document || a.video || a.card || a.post || a.reaction || a.emoji,
  )
  const lines = read.map((a) =>
    a.reaction
      ? describeReaction(a)
      : a.emoji
        ? `[${fromCustomer ? 'Customer sent' : 'Sent'} a sticker: ${a.emoji}]`
        : a.post
          ? describePost(a)
          : a.card
            ? `[Sent a card: ${a.card.title}, ${a.card.price}, button "${a.card.button}"]`
            : a.photo
              ? describePhoto(a.photo, fromCustomer)
              : a.video
                ? `[${fromCustomer ? 'Customer sent' : 'Sent'} a video. It shows: ${a.video.seen}]`
                : a.document
                  ? describeDocument(a.document, a.name, fromCustomer)
                  : `[${fromCustomer ? 'Customer sent a voice note' : 'Voice note'}: "${a.transcript?.trim()}"]`,
  )
  const rest = attachments.filter((a) => !read.includes(a))
  if (rest.length) {
    const label = attachmentLabel(rest[0]?.type ?? '').toLowerCase()
    const what = rest.length === 1 ? `a ${label}` : `${rest.length} ${label}s`
    lines.push(fromCustomer ? `[Customer sent ${what}]` : `[Sent ${what}]`)
  }
  return lines.join('\n')
}

type HistoryOptions = { since?: Date | null; limit?: number }

/** The latest customer-visible messages, oldest first. Notes and activity lines stay out. */
async function recentMessages(db: Db, conversationId: string, { since, limit = HISTORY_LIMIT }: HistoryOptions) {
  const rows = await db
    .select({ senderType: messages.senderType, content: messages.content, attachments: messages.attachments })
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, conversationId),
        eq(messages.isPrivate, false),
        ne(messages.senderType, 'system'),
        since ? gt(messages.createdAt, since) : undefined,
      ),
    )
    .orderBy(desc(messages.createdAt))
    .limit(limit)
  return rows
    .reverse()
    .map((m) => {
      const fromCustomer = m.senderType === 'contact'
      const content = [describeFiles(m.attachments, fromCustomer), m.content.trim()].filter(Boolean).join('\n')
      return { senderType: m.senderType, content }
    })
    .filter((m) => m.content)
}

/**
 * The latest part of the chat as the model sees it, oldest first. Notes and activity lines stay out.
 * `since` limits it to messages after that time.
 */
export async function chatHistory(db: Db, conversationId: string, options: HistoryOptions = {}): Promise<ChatTurn[]> {
  const rows = await recentMessages(db, conversationId, options)
  return rows.map((m) => ({ role: m.senderType === 'contact' ? 'user' : 'assistant', content: m.content }))
}

const SPEAKERS = { contact: 'Customer', user: 'Teammate', ai: 'AI' } as const

/** The chat as lines naming who wrote each message (customer, teammate or AI), for memory and summaries. */
export async function chatTranscript(db: Db, conversationId: string, options: HistoryOptions = {}) {
  const rows = await recentMessages(db, conversationId, options)
  return rows.map((m) => `${SPEAKERS[m.senderType as keyof typeof SPEAKERS] ?? 'Shop'}: ${m.content}`).join('\n')
}
