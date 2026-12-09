import { env } from '@harbor/env'

/**
 * Telegram Bot API: the shop's private bot for its team (not customers), which also posts in the shop's channels
 * (packages/posts). Plain HTTPS calls with the bot token; the worker polls getUpdates, so it works without a public
 * address.
 */
const API = () => env.TELEGRAM_API_URL

export type TelegramButton = { text: string; data?: string; url?: string }

export type TelegramUpdate = {
  update_id: number
  message?: {
    message_id: number
    /** Unix seconds. */
    date: number
    chat: { id: number; type: string }
    from?: { first_name?: string; username?: string }
    text?: string
    /** The words sent with a file or photo. */
    caption?: string
    document?: TelegramFile & { file_name?: string }
    /** One photo in several sizes, smallest first. */
    photo?: TelegramFile[]
    /** A voice note recorded in Telegram (OGG/Opus). */
    voice?: TelegramFile & { duration?: number; mime_type?: string }
    /** An audio file sent as music, e.g. a recording shared from another app. */
    audio?: TelegramFile & { duration?: number; mime_type?: string; file_name?: string }
    /** Shared by the photos and files sent together as one album; each comes as its own message. */
    media_group_id?: string
    /** Set when they used Telegram's Reply on one of the bot's messages. */
    reply_to_message?: { message_id: number; text?: string }
  }
  /** The bot was added to, changed in or removed from a chat, e.g. made an admin of the shop's channel. */
  my_chat_member?: {
    chat: { id: number; type: string; title?: string; username?: string }
    new_chat_member: { status: string; can_post_messages?: boolean }
  }
  callback_query?: {
    id: string
    data?: string
    from: { id: number; first_name?: string }
    message?: { message_id: number; chat: { id: number } }
  }
}

export type TelegramFile = { file_id: string; file_size?: number }

/** Bots can download files up to this size. */
export const TELEGRAM_MAX_DOWNLOAD = 20 * 1024 * 1024

export class TelegramError extends Error {}

async function call<T>(
  token: string,
  method: string,
  body: Record<string, unknown> = {},
  timeoutMs = 15_000,
): Promise<T> {
  const res = await fetch(`${API()}/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  })
  const json = (await res.json().catch(() => ({}))) as { ok?: boolean; result?: T; description?: string }
  if (!json.ok) throw new TelegramError(json.description ?? `Telegram ${method} failed (${res.status})`)
  return json.result as T
}

const keyboard = (buttons?: TelegramButton[][]) =>
  buttons?.length
    ? {
        reply_markup: {
          inline_keyboard: buttons.map((row) =>
            row.map((b) => (b.url ? { text: b.text, url: b.url } : { text: b.text, callback_data: b.data })),
          ),
        },
      }
    : {}

export const telegram = {
  /** Who the bot is; also checks the token. */
  getMe: (token: string) => call<{ id: number; username: string; first_name: string }>(token, 'getMe'),

  getUpdates: (token: string, offset: number) =>
    call<TelegramUpdate[]>(token, 'getUpdates', {
      offset,
      timeout: 0,
      allowed_updates: ['message', 'callback_query', 'my_chat_member'],
    }),

  /** `html` is Telegram's HTML subset: <b>, <i>, <a href>, <code>. */
  sendMessage: (token: string, chatId: string, html: string, buttons?: TelegramButton[][]) =>
    call<{ message_id: number }>(token, 'sendMessage', {
      chat_id: chatId,
      text: html,
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
      ...keyboard(buttons),
    }),

  editMessage: (token: string, chatId: string, messageId: number, html: string) =>
    call(token, 'editMessageText', { chat_id: chatId, message_id: messageId, text: html, parse_mode: 'HTML' }),

  answerCallback: (token: string, callbackId: string, text?: string) =>
    call(token, 'answerCallbackQuery', { callback_query_id: callbackId, text }),

  /** A file (a report PDF, an Excel export, a chart) sent as a document; photos stay sharp this way too. */
  sendDocument: async (token: string, chatId: string, file: { bytes: Uint8Array; name: string; type: string }) => {
    const form = new FormData()
    form.append('chat_id', chatId)
    form.append('document', new Blob([file.bytes as Uint8Array<ArrayBuffer>], { type: file.type }), file.name)
    const res = await fetch(`${API()}/bot${token}/sendDocument`, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(60_000),
    })
    const json = (await res.json().catch(() => ({}))) as { ok?: boolean; description?: string }
    if (!json.ok) throw new TelegramError(json.description ?? `Telegram sendDocument failed (${res.status})`)
  },

  /** A file someone sent the bot. */
  download: async (token: string, fileId: string) => {
    const { file_path } = await call<{ file_path?: string }>(token, 'getFile', { file_id: fileId })
    if (!file_path) throw new TelegramError('Telegram has no copy of that file')
    const res = await fetch(`${API()}/file/bot${token}/${file_path}`, { signal: AbortSignal.timeout(60_000) })
    if (!res.ok) throw new TelegramError(`Telegram file download failed (${res.status})`)
    return new Uint8Array(await res.arrayBuffer())
  },

  /** "typing…" while the assistant thinks. */
  typing: (token: string, chatId: string) =>
    call(token, 'sendChatAction', { chat_id: chatId, action: 'typing' }).catch(() => undefined),
}

const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/**
 * The assistant writes **bold** and [label](/app/path) links (as in the app). Telegram gets HTML, with app
 * paths made absolute so a tap opens the right page.
 */
export function toTelegramHtml(markdown: string, publicUrl: string) {
  const base = publicUrl.replace(/\/$/, '')
  return escapeHtml(markdown)
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, label: string, href: string) => {
      const url = href.startsWith('/') ? `${base}${href}` : href
      return /^https?:\/\//.test(url) ? `<a href="${url.replace(/"/g, '&quot;')}">${label}</a>` : label
    })
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
}

export { escapeHtml as escapeTelegram }
