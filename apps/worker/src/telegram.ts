import {
  ApprovalError,
  answerShopAssistant,
  askedChoice,
  askShopAssistant,
  decideAsk,
  ownUploadLink,
  type RecoveredReply,
  transcribe,
} from '@harbor/ai'
import {
  escapeTelegram,
  TELEGRAM_MAX_DOWNLOAD,
  TelegramError,
  type TelegramFile,
  type TelegramUpdate,
  telegram,
  toTelegramHtml,
} from '@harbor/channels'
import {
  and,
  answerQuestion,
  confirmOrder,
  type Db,
  decryptSecret,
  eq,
  getAiSettingsCached,
  getOrder,
  getWorkspace,
  gt,
  inShop,
  members,
  OrderError,
  ownerQuestions,
  requireShopId,
  sendQuestionDraft,
  sql,
  telegramBots,
  telegramChannelChanged,
  telegramLinks,
  users,
} from '@harbor/db'
import { publicUrl as base } from '@harbor/env'
import { log } from '@harbor/log'
import { type OwnerAnswerJob, QUEUES } from '@harbor/shared'
import { defineAbilityFor } from '@harbor/shared/ability'
import { assistantFileType, readUpload, safeFileName, saveUpload } from '@harbor/storage'
import type { PgBoss } from 'pg-boss'

const POLL_MS = 3_000
const publicUrl = () => base
/** The owner assistant's chat thread for Telegram, apart from each chat in the app: it remembers the chat itself. */
const TELEGRAM_CHAT = 'telegram'
/** An album's parts arrive within moments; one still this fresh at the end of a batch may have more coming. */
const ALBUM_WAIT_S = 3
/** Longer voice notes are refused: a spoken request rarely needs more, and each minute costs transcription. */
const MAX_VOICE_SECONDS = 5 * 60

type Bot = typeof telegramBots.$inferSelect & { token: string }

/** Someone linked in this shop: who they are now and their role here (they may have been removed). */
async function linkedTeammate(db: Db, chatId: string) {
  const [link] = await db
    .select({ userId: telegramLinks.userId, name: users.name, banned: users.banned })
    .from(telegramLinks)
    .innerJoin(users, eq(users.id, telegramLinks.userId))
    .where(eq(telegramLinks.chatId, chatId))
  if (!link || link.banned) return undefined
  const [member] = await db
    .select({ role: members.role })
    .from(members)
    .where(and(eq(members.userId, link.userId), eq(members.organizationId, requireShopId())))
  return member ? { id: link.userId, name: link.name, role: member.role } : undefined
}

/** `/start CODE` from the link the app showed: ties this Telegram chat to that teammate. */
async function linkChat(db: Db, bot: Bot, chatId: string, code: string, telegramName: string) {
  const [link] = await db
    .update(telegramLinks)
    .set({ chatId, telegramName, linkedAt: new Date(), code: null, codeExpiresAt: null })
    .where(and(eq(telegramLinks.code, code.trim().toUpperCase()), gt(telegramLinks.codeExpiresAt, new Date())))
    .returning({ userId: telegramLinks.userId })
  if (!link) {
    await telegram.sendMessage(
      bot.token,
      chatId,
      'That link has expired. Open Settings → Telegram in the app and tap “Link my Telegram” again.',
    )
    return
  }
  // One teammate per Telegram chat: an older link from this chat goes.
  await db
    .delete(telegramLinks)
    .where(and(eq(telegramLinks.chatId, chatId), sql`${telegramLinks.userId} <> ${link.userId}`))
  const [person] = await db.select({ name: users.name }).from(users).where(eq(users.id, link.userId))
  const shop = await getWorkspace(db)
  await telegram.sendMessage(
    bot.token,
    chatId,
    `✅ Linked, ${escapeTelegram(person?.name ?? 'there')}. I’m the assistant for <b>${escapeTelegram(shop.name)}</b>.\n\nAsk me anything about chats, orders, sales or stock, or tell me what to change. I’ll also send you alerts and a short daily summary.`,
  )
}

type Attachment = { fileId: string; name: string; size?: number }
type FilePart = { type: 'file'; data: URL; mediaType: string; filename: string }

/** The file or photo in a message, if any; for a photo, its largest size. */
function attachmentOf(message: NonNullable<TelegramUpdate['message']>): Attachment | null {
  if (message.document) {
    const { file_id, file_name, file_size } = message.document
    return { fileId: file_id, name: file_name ?? `file-${message.message_id}`, size: file_size }
  }
  const photo = message.photo?.at(-1)
  return photo ? { fileId: photo.file_id, name: `photo-${message.message_id}.jpg`, size: photo.file_size } : null
}

/**
 * Saves a file they sent in our storage, as the app's Ask chat does, for the assistant to get as a link (it puts the
 * file in their sandbox); what to tell them when it can't.
 */
async function attach(bot: Bot, file: Attachment): Promise<FilePart | { error: string }> {
  if ((file.size ?? 0) > TELEGRAM_MAX_DOWNLOAD) return { error: 'Files can be up to 20 MB.' }
  try {
    const bytes = await telegram.download(bot.token, file.fileId)
    const mediaType = assistantFileType(bytes, file.name)
    if (!mediaType) return { error: 'Send Excel, CSV, PDF or a photo.' }
    const path = await saveUpload(bytes, mediaType)
    return { type: 'file', data: new URL(ownUploadLink(path)), mediaType, filename: safeFileName(file.name) }
  } catch (err) {
    log.warn('[telegram] file not taken:', err instanceof Error ? err.message : err)
    return { error: 'Couldn’t take that file right now. Try again in a moment.' }
  }
}

/** A teammate's message: answered by the shop assistant, with the recent conversation for context. */
async function answer(db: Db, bot: Bot, chatId: string, words: string, files: Attachment[] = []) {
  const teammate = await linkedTeammate(db, chatId)
  if (!teammate) {
    await telegram.sendMessage(
      bot.token,
      chatId,
      'This bot is private to a shop’s team. To use it, open Settings → Telegram in the app and tap “Link my Telegram”.',
    )
    return
  }
  void telegram.typing(bot.token, chatId)
  const attached: FilePart[] = []
  for (const file of files) {
    const part = await attach(bot, file)
    if ('error' in part) {
      await telegram.sendMessage(bot.token, chatId, escapeTelegram(part.error))
      return
    }
    attached.push(part)
  }
  // Only the new message: the Telegram chat's memory thread has the rest.
  const content = [...(words ? [{ type: 'text' as const, text: words }] : []), ...attached]
  const reply = await askShopAssistant([{ role: 'user', content }], {
    userId: teammate.id,
    userName: teammate.name,
    role: teammate.role,
    chat: TELEGRAM_CHAT,
  })
  await sendReply(bot, chatId, reply)
}

/**
 * A voice note from a teammate: turned into words with the shop's Voice model (the same one customers' voice notes
 * use, so Nepali, English and a mix work alike), shown back so they can see what was heard, then answered like a
 * typed message. Only a linked teammate's note is transcribed, so a stranger can't run up the cost.
 */
async function heard(
  db: Db,
  bot: Bot,
  chatId: string,
  voice: TelegramFile & { duration?: number; mime_type?: string },
  caption: string,
) {
  if (!(await linkedTeammate(db, chatId))) return answer(db, bot, chatId, '')
  const say = (text: string) => telegram.sendMessage(bot.token, chatId, escapeTelegram(text))
  if ((voice.duration ?? 0) > MAX_VOICE_SECONDS)
    return say('Voice notes can be up to 5 minutes. Send a shorter one or type it.')
  if ((voice.file_size ?? 0) > TELEGRAM_MAX_DOWNLOAD)
    return say('That recording is too big. Send a shorter one or type it.')
  if (!(await getAiSettingsCached(db)).voiceProvider) {
    return say('Voice notes need a Voice model. Choose one in Settings → Models, keys & usage, or type your message.')
  }
  void telegram.typing(bot.token, chatId)
  let words: string | undefined
  try {
    const bytes = await telegram.download(bot.token, voice.file_id)
    words = (await transcribe(db, { bytes, mimeType: voice.mime_type ?? 'audio/ogg', name: 'voice.ogg' }))?.trim()
  } catch (err) {
    log.warn('[telegram] voice note not taken:', err instanceof Error ? err.message : err)
  }
  if (!words) return say('I couldn’t make out that voice note. Try again or type it.')
  await say(`🎙️ Heard: “${words.slice(0, 500)}${words.length > 500 ? '…' : ''}”`)
  return answer(db, bot, chatId, [words, caption].filter(Boolean).join('\n').slice(0, 4000))
}

type AssistantReply = Awaited<ReturnType<typeof askShopAssistant>>

/** The assistant's words (its memory keeps them), and Approve / Decline when its run waits for the owner's OK. */
async function sendReply(bot: Bot, chatId: string, reply: AssistantReply) {
  const content = reply.text || (reply.waiting ? '' : 'Sorry, I could not answer that.')
  if (content) await telegram.sendMessage(bot.token, chatId, toTelegramHtml(content, publicUrl()))
  for (const file of reply.files ?? []) {
    const read = await readUpload(file.url).catch(() => null)
    if (!read) continue
    await telegram
      .sendDocument(bot.token, chatId, { bytes: read.bytes, name: file.name, type: read.mimeType })
      .catch((err) => log.warn('[telegram] file', err instanceof Error ? err.message : err))
  }
  // A question the agent asked: its choices as buttons; a typed reply answers it too.
  if (reply.waiting?.question) {
    const { text, options } = reply.waiting.question
    await telegram.sendMessage(
      bot.token,
      chatId,
      `<b>${escapeTelegram(text)}</b>${options.length ? '' : '\nReply with your answer.'}`,
      options.length
        ? options.map((label, i) => [{ text: label, data: `${QUESTION_CHOICE}:${reply.waiting?.runId}:${i}` }])
        : undefined,
    )
    return
  }
  if (reply.waiting?.plan) {
    await telegram.sendMessage(bot.token, chatId, approvalText(reply.waiting), [
      [
        { text: 'Approve plan', data: `${APPROVE_PLAN}:${reply.waiting.runId}` },
        { text: 'Change it', data: `${CHANGE_PLAN}:${reply.waiting.runId}` },
      ],
    ])
  } else if (reply.waiting) {
    await telegram.sendMessage(bot.token, chatId, approvalText(reply.waiting), [
      [
        { text: 'Approve', data: `${APPROVE_RUN}:${reply.waiting.runId}` },
        { text: 'Decline', data: `${DECLINE_RUN}:${reply.waiting.runId}` },
      ],
    ])
  }
}

/** Replies a restart cut short that the worker carried on (recoverAssistantRuns): sent to each teammate's Telegram. */
export async function sendRecoveredReplies(db: Db, replies: RecoveredReply[]) {
  for (const { meta, reply } of replies) {
    await inShop(meta.shopId, async () => {
      const [row] = await db.select().from(telegramBots)
      const [link] = await db
        .select({ chatId: telegramLinks.chatId })
        .from(telegramLinks)
        .where(eq(telegramLinks.userId, meta.userId))
      if (!row || !link?.chatId) return
      await sendReply({ ...row, token: decryptSecret(row.tokenEncrypted) }, link.chatId, reply)
    })
  }
}

const APPROVE_RUN = 'ra'
/** A choice in a question the agent asked: `qo:<runId>:<index>`. */
const QUESTION_CHOICE = 'qo'
const DECLINE_RUN = 'rd'
const APPROVE_PLAN = 'pa'
const CHANGE_PLAN = 'pc'

/** What the paused tool call would do, as the owner reads it before tapping Approve. */
function approvalText(waiting: NonNullable<AssistantReply['waiting']>) {
  if (waiting.card) {
    const { title, link, rows = [], notes = [], steps = [] } = waiting.card
    const shown = rows
      .slice(0, 20)
      .map((r) => `• ${escapeTelegram(r.name)}: ${r.from ? `${escapeTelegram(r.from)} → ` : ''}${escapeTelegram(r.to)}`)
    const more = rows.length > 20 ? [`…and ${rows.length - 20} more`] : []
    const heading = link
      ? `<a href="${escapeTelegram(`${publicUrl()}${link}`)}"><b>${escapeTelegram(title)}</b></a>`
      : `<b>${escapeTelegram(title)}</b>`
    // A plan: each change in the order it runs, with its own details.
    const planned = steps.map((step, i) =>
      [
        `${i + 1}. ${escapeTelegram(step.title.replace(/\?$/, ''))}`,
        ...(step.notes ?? []).map((n) => `   ${escapeTelegram(n)}`),
        ...(step.rows ?? [])
          .slice(0, 5)
          .map(
            (r) =>
              `   • ${escapeTelegram(r.name)}: ${r.from ? `${escapeTelegram(r.from)} → ` : ''}${escapeTelegram(r.to)}`,
          ),
      ].join('\n'),
    )
    // Telegram takes 4096 characters a message; a long plan is cut short.
    const said = notes.map((n) => escapeTelegram(n.length > 3000 ? `${n.slice(0, 3000)}…` : n))
    return [heading, ...said, ...shown, ...more, ...planned].join('\n')
  }
  const [connector, ...rest] = waiting.toolName.split('_')
  return `Allow ${escapeTelegram(connector ?? '')} to ${escapeTelegram(rest.join(' '))}?`
}

/** Question alerts end with this tag, so a Reply to one finds its question. */
export const QUESTION_TAG = /#Q([0-9a-f]{8})\b/

async function answerOnTelegram(db: Db, boss: PgBoss, bot: Bot, chatId: string, shortId: string, answer: string) {
  const teammate = await linkedTeammate(db, chatId)
  if (!teammate) return
  const [question] = await db
    .select({ id: ownerQuestions.id, status: ownerQuestions.status })
    .from(ownerQuestions)
    .where(sql`${ownerQuestions.id}::text like ${`${shortId}%`}`)
  if (!question) return telegram.sendMessage(bot.token, chatId, 'I could not find that question any more.')
  const answered = await answerQuestion(db, question.id, answer.slice(0, 2000), {
    id: teammate.id,
    name: teammate.name,
  })
  if (!answered) return telegram.sendMessage(bot.token, chatId, 'Someone already answered that one. Thanks!')
  await boss.send(QUEUES.ownerAnswer, { questionId: question.id } satisfies OwnerAnswerJob, { retryLimit: 2 })
  await telegram.sendMessage(bot.token, chatId, '👍 Thanks, I’ll pass that on to the customer.')
}

/** Buttons on alerts, e.g. "Confirm order". Checked against the teammate's role in the shop. */
async function button(db: Db, boss: PgBoss, bot: Bot, update: NonNullable<TelegramUpdate['callback_query']>) {
  const chatId = String(update.message?.chat.id ?? update.from.id)
  const teammate = await linkedTeammate(db, chatId)
  const [action, id] = (update.data ?? '').split(':')
  if (!teammate || !id) return telegram.answerCallback(bot.token, update.id, 'Not allowed')
  if (action === 'approve' || action === 'reject') {
    if (!defineAbilityFor({ id: teammate.id, role: teammate.role }).can('update', 'Conversation')) {
      return telegram.answerCallback(bot.token, update.id, 'Your role cannot do that')
    }
    try {
      const done = await decideAsk(
        db,
        boss,
        id,
        {
          id: teammate.id,
          name: teammate.name,
          role: teammate.role,
          money: defineAbilityFor({ id: teammate.id, role: teammate.role }).can('manage', 'Money'),
        },
        { approve: action === 'approve' },
      )
      await telegram.answerCallback(bot.token, update.id, done)
      if (update.message) {
        await telegram.editMessage(
          bot.token,
          chatId,
          update.message.message_id,
          `${action === 'approve' ? '✅' : '🗑'} ${escapeTelegram(done)} by ${escapeTelegram(teammate.name)}.`,
        )
      }
    } catch (err) {
      await telegram.answerCallback(
        bot.token,
        update.id,
        err instanceof ApprovalError ? err.message : 'Could not do that',
      )
    }
    return
  }
  // The team agrees with the AI's draft for a question: it goes to the customer as written.
  if (action === 'senddraft') {
    if (!defineAbilityFor({ id: teammate.id, role: teammate.role }).can('update', 'Conversation')) {
      return telegram.answerCallback(bot.token, update.id, 'Your role cannot do that')
    }
    const sent = await sendQuestionDraft(db, boss, id, { id: teammate.id, name: teammate.name })
    await telegram.answerCallback(bot.token, update.id, sent ? 'Sent' : 'Someone already answered that one')
    if (sent && update.message) {
      await telegram.editMessage(
        bot.token,
        chatId,
        update.message.message_id,
        `✅ Sent the AI’s reply, by ${escapeTelegram(teammate.name)}.`,
      )
    }
    return
  }
  if (action === APPROVE_PLAN || action === CHANGE_PLAN) {
    const approved = action === APPROVE_PLAN
    await telegram.answerCallback(bot.token, update.id, approved ? 'Approved' : 'Tell me what to change')
    if (update.message) {
      await telegram.editMessage(
        bot.token,
        chatId,
        update.message.message_id,
        approved ? `✅ Plan approved by ${escapeTelegram(teammate.name)}.` : '✏️ What should I change in the plan?',
      )
    }
    if (approved) void telegram.typing(bot.token, chatId)
    try {
      const reply = await answerShopAssistant(
        { userId: teammate.id, userName: teammate.name, role: teammate.role, chat: TELEGRAM_CHAT },
        { runId: id, approved, plan: true },
      )
      // On "Change it" the agent waits for the owner's next message, so nothing more is sent.
      if (approved) await sendReply(bot, chatId, reply)
    } catch (err) {
      log.warn('[telegram] plan not resumed:', err instanceof Error ? err.message : err)
      await telegram.sendMessage(bot.token, chatId, 'That plan has expired. Ask again.')
    }
    return
  }
  if (action === QUESTION_CHOICE) {
    const index = Number((update.data ?? '').split(':')[2])
    const who = { userId: teammate.id, userName: teammate.name, role: teammate.role, chat: TELEGRAM_CHAT }
    const label = await askedChoice(who, id, index).catch(() => undefined)
    await telegram.answerCallback(bot.token, update.id, label ?? 'That question has expired')
    if (!label) return
    if (update.message) {
      await telegram.editMessage(bot.token, chatId, update.message.message_id, `✅ ${escapeTelegram(label)}`)
    }
    // The choice as the teammate's reply: the paused run carries on with it.
    await answer(db, bot, chatId, label)
    return
  }
  if (action === APPROVE_RUN || action === DECLINE_RUN) {
    const approved = action === APPROVE_RUN
    await telegram.answerCallback(bot.token, update.id, approved ? 'Approved' : 'Declined')
    if (update.message) {
      await telegram.editMessage(
        bot.token,
        chatId,
        update.message.message_id,
        `${approved ? '✅ Approved' : '🗑 Declined'} by ${escapeTelegram(teammate.name)}.`,
      )
    }
    void telegram.typing(bot.token, chatId)
    try {
      const reply = await answerShopAssistant(
        { userId: teammate.id, userName: teammate.name, role: teammate.role, chat: TELEGRAM_CHAT },
        { runId: id, approved },
      )
      await sendReply(bot, chatId, reply)
    } catch (err) {
      log.warn('[telegram] approval not resumed:', err instanceof Error ? err.message : err)
      await telegram.sendMessage(bot.token, chatId, 'That request has expired. Ask again.')
    }
    return
  }
  if (action === 'confirm') {
    if (!defineAbilityFor({ id: teammate.id, role: teammate.role }).can('update', 'Order')) {
      return telegram.answerCallback(bot.token, update.id, 'Your role cannot confirm orders')
    }
    try {
      const confirmed = await confirmOrder(db, id, { id: teammate.id, name: teammate.name })
      const order = confirmed ? await getOrder(db, confirmed) : undefined
      await telegram.answerCallback(bot.token, update.id, order ? 'Confirmed' : 'Already handled')
      if (update.message) {
        await telegram.editMessage(
          bot.token,
          chatId,
          update.message.message_id,
          order
            ? `✅ Order #${order.number} confirmed by ${escapeTelegram(teammate.name)}.`
            : 'This order was already handled.',
        )
      }
    } catch (err) {
      await telegram.answerCallback(bot.token, update.id, err instanceof OrderError ? err.message : 'Could not confirm')
    }
  }
}

/** Updates that belong together: an album's messages as one, everything else alone. */
function groupAlbums(updates: TelegramUpdate[]) {
  const groups: TelegramUpdate[][] = []
  for (const update of updates) {
    const album = update.message?.media_group_id
    const last = groups.at(-1)
    if (album && last?.[0]?.message?.media_group_id === album) last.push(update)
    else groups.push([update])
  }
  return groups
}

async function handle(db: Db, boss: PgBoss, bot: Bot, [update, ...rest]: TelegramUpdate[]) {
  if (!update) return
  if (update.callback_query) return button(db, boss, bot, update.callback_query)
  if (update.my_chat_member) return telegramChannelChanged(db, update.my_chat_member)
  const message = update.message
  // Private chats only: the bot is a one-to-one line, not a group member.
  if (message?.chat.type !== 'private') return
  const chatId = String(message.chat.id)
  const messages = [message, ...rest.flatMap((u) => (u.message ? [u.message] : []))]
  const voice = message.voice ?? message.audio
  if (voice) return heard(db, bot, chatId, voice, message.caption ?? '')
  const files = messages.flatMap((m) => attachmentOf(m) ?? [])
  if (files.length) {
    // An album's caption sits on one of its messages.
    const caption = messages.find((m) => m.caption)?.caption ?? ''
    return answer(db, bot, chatId, caption.slice(0, 4000), files)
  }
  if (!message.text) return
  // A Reply to a question the AI asked: that is the answer.
  const asked = message.reply_to_message?.text?.match(QUESTION_TAG)
  if (asked?.[1]) return answerOnTelegram(db, boss, bot, chatId, asked[1], message.text)
  const start = message.text.match(/^\/start(?:\s+(\S+))?/)
  if (start) {
    if (start[1]) return linkChat(db, bot, chatId, start[1], message.from?.first_name ?? message.from?.username ?? '')
    return answer(db, bot, chatId, 'Hi')
  }
  return answer(db, bot, chatId, message.text.slice(0, 4000))
}

/** Reads new updates for every shop's bot. A bad token is reported once in the log and skipped. */
export async function pollTelegramOnce(db: Db, boss: PgBoss) {
  const bots = await db.select().from(telegramBots)
  for (const row of bots) {
    await inShop(row.shopId, async () => {
      const bot: Bot = { ...row, token: decryptSecret(row.tokenEncrypted) }
      let updates: TelegramUpdate[]
      try {
        updates = await telegram.getUpdates(bot.token, row.updateOffset)
      } catch (err) {
        if (err instanceof TelegramError) log.warn(`[telegram] @${row.username}: ${err.message}`)
        return
      }
      const groups = groupAlbums(updates)
      for (const [i, group] of groups.entries()) {
        const newest = group.at(-1)
        if (!newest) continue
        // An album still arriving waits for the next poll, which reads it again in full.
        const sentAt = newest.message?.date ?? 0
        if (i === groups.length - 1 && newest.message?.media_group_id && Date.now() / 1000 - sentAt < ALBUM_WAIT_S)
          break
        // Saved first: one bad update must not be retried forever.
        await db
          .update(telegramBots)
          .set({ updateOffset: newest.update_id + 1 })
          .where(eq(telegramBots.shopId, row.shopId))
        await handle(db, boss, bot, group).catch((err) => log.error('[telegram] update failed', err))
      }
    })
  }
}

export function startTelegram(db: Db, boss: PgBoss) {
  let running = false
  const timer = setInterval(async () => {
    if (running) return
    running = true
    await pollTelegramOnce(db, boss).catch((err) => log.error('[telegram] poll failed', err))
    running = false
  }, POLL_MS)
  return () => clearInterval(timer)
}
