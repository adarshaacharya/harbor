import {
  AI_NOTICE_NOTE,
  ASKS_FOR_PERSON_FROM,
  aiNoticeLine,
  artifactStepMessage,
  chatHistory,
  choicesAsText,
  decideOnMessage,
  generateReply,
  goingInCircles,
  handOver,
  handoverSignals,
  joinedReply,
  SKIP_REPLY_BELOW,
  TRICK_FROM,
  withAiNotice,
} from '@harbor/ai'
import { ChannelError } from '@harbor/channels'
import {
  agentOverLimit,
  aiLimitCached,
  aiOn,
  and,
  artifactCards,
  chatOverLimit,
  contactIdentities,
  conversations,
  type Db,
  deliverAiMessage,
  desc,
  eq,
  getAiSettingsCached,
  gt,
  inboxes,
  isNotNull,
  logAiActivity,
  messages,
  ne,
  notInArray,
  sql,
  trackLinks,
  whileAiReplies,
  workspaceSettings,
} from '@harbor/db'
import { log } from '@harbor/log'
import type { ProductCard } from '@harbor/shared'
import { readUpload } from '@harbor/storage'
import type { PgBoss } from 'pg-boss'
import { adapterFor } from './channel-adapters.ts'
import type { Adapters } from './inbound.ts'
import { emailAwayVisitor } from './visitor-email.ts'

// WhatsApp captions are capped at 1024 characters; longer text goes as its own message.
const MAX_CAPTION = 1024
/** How a channel shows a sent file; anything else goes as a document. */
const MEDIA_TYPES = ['image', 'audio', 'video'] as const

/** A product card sent as a plain photo: its name, price and page, as a person would caption it. */
const cardCaption = (card: ProductCard) => [`${card.title} · ${card.price}`, card.link].filter(Boolean).join('\n')

/**
 * Whether the customer wrote again after this message. Compared in the database, because a JS Date
 * keeps milliseconds while Postgres keeps microseconds: the message itself would otherwise look newer.
 */
async function hasNewerCustomerMessage(db: Db, conversationId: string, messageId: string, answered: string[] = []) {
  const [newer] = await db
    .select({ id: messages.id })
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, conversationId),
        eq(messages.senderType, 'contact'),
        ne(messages.id, messageId),
        answered.length ? notInArray(messages.id, answered) : undefined,
        gt(messages.createdAt, sql`(select m.created_at from messages m where m.id = ${messageId})`),
      ),
    )
    .limit(1)
  return Boolean(newer)
}

/** How many chats get an AI reply written at the same time. */
export const REPLIES_AT_ONCE = 5

/** Whether the AI already wrote in this chat (sent, or waiting to be sent). */
async function aiSpokeIn(db: Db, conversationId: string) {
  const [row] = await db
    .select({ id: messages.id })
    .from(messages)
    .where(and(eq(messages.conversationId, conversationId), eq(messages.senderType, 'ai')))
    .limit(1)
  return Boolean(row)
}

/** Runs the AI agent for one inbound message and queues its reply. */
export async function processAiReply(db: Db, boss: PgBoss, conversationId: string, messageId: string) {
  const [conversation] = await db.select().from(conversations).where(eq(conversations.id, conversationId))
  const [inbound] = await db.select().from(messages).where(eq(messages.id, messageId))
  if (!conversation?.aiEnabled || !inbound) return
  // The customer sent this while the AI was writing, and that reply took it in (join-reply.ts).
  if (joinedReply(inbound.id)) return
  // A reaction they took back before the AI got to it asks nothing.
  if (inbound.attachments.some((a) => a.reaction?.removed)) return
  // A teammate just replied here: the AI stays quiet a while so it doesn't talk over them.
  if (conversation.aiPausedUntil && conversation.aiPausedUntil > new Date()) return
  // The master switch in Settings → AI assistant turns the AI off on every channel, as does having no model.
  if (!aiOn(await getAiSettingsCached(db))) return

  // When the customer sends several messages in a row, only the job for the newest one answers them all.
  if (await hasNewerCustomerMessage(db, conversationId, inbound.id)) return
  // At the monthly AI limit the owner may have chats go to the team instead of the AI.
  const limit = await aiLimitCached(db)
  if (limit.paused && limit.limitReplies === 'handover') {
    return handOver(
      db,
      conversationId,
      'ai-limit',
      'The shop reached its monthly AI limit, so a person needs to reply.',
    )
  }
  // The owner capped the sales agent's own spend: past it, chats go to the team.
  if (await agentOverLimit(db, 'sales')) {
    return handOver(
      db,
      conversationId,
      'ai-limit',
      'The sales agent reached its monthly limit, so a person needs to reply.',
    )
  }

  // One chat can't run up the bill: past its daily AI budget it goes to a person.
  const overChat = await chatOverLimit(db, conversationId)
  if (overChat) {
    return handOver(
      db,
      conversationId,
      'chat-limit',
      `This chat used its AI budget for today ($${overChat.limit.toFixed(2)}), so a person needs to reply.`,
    )
  }

  const history = await chatHistory(db, conversationId)
  if (history.at(-1)?.role !== 'user') return // someone already answered

  // From here the AI is working on it: open inboxes show it live until the reply lands or the AI steps back.
  return whileAiReplies(db, conversation.shopId, conversationId, () =>
    writeReply(db, boss, conversation, inbound, history),
  )
}

/** The AI's part of a reply: the quick checks, then writing and delivering it, or handing the chat to a person. */
async function writeReply(
  db: Db,
  boss: PgBoss,
  conversation: typeof conversations.$inferSelect,
  inbound: typeof messages.$inferSelect,
  history: Awaited<ReturnType<typeof chatHistory>>,
) {
  const conversationId = conversation.id
  // The Decisions model, when set up, settles the easy cases before the writing model runs. Without it (or when
  // it fails) the writing model answers as before and can still hand over by itself.
  const checks = await decideOnMessage(db, conversationId, inbound.id)
  if (checks?.trick !== undefined && checks.trick >= TRICK_FROM) {
    return handOver(db, conversationId, 'trick', 'The customer’s message looks like an attempt to trick the AI.')
  }
  // Asking for a person always gets one, whichever agent has the chat and whatever its skills say. The chat is the
  // team's first; the AI only says, in the customer's language, that a teammate will reply.
  const askedForPerson = checks?.asksForPerson !== undefined && checks.asksForPerson >= ASKS_FOR_PERSON_FROM
  if (askedForPerson) {
    await handOver(db, conversationId, 'asked-for-person', 'The customer asked to talk to a person.')
  }
  // Two replies in a row that didn't move the customer forward: a person takes it rather than a third round.
  if (!askedForPerson && (await goingInCircles(history))) {
    return handOver(
      db,
      conversationId,
      'stuck',
      'The AI got stuck: it kept answering without helping the customer further.',
    )
  }
  // Upset, money back, a damaged item: signals for the agent, which follows the shop's own rules on when to call a
  // person (and its Returns skill). Only tricks go straight to the team.
  const signals = handoverSignals({
    needsPerson: checks?.handover,
    damagePhoto: inbound.attachments.some((a) => a.photo?.kind === 'damage'),
  })
  // Only thanks, ok or an emoji: nothing to answer. A photo always gets an answer, even without words.
  const hasPhoto = inbound.attachments.some((a) => a.type === 'image')
  if (checks && checks.needsReply < SKIP_REPLY_BELOW && !hasPhoto && !askedForPerson) {
    await logAiActivity(db, {
      conversationId,
      kind: 'quiet',
      summary: 'Nothing to answer',
      data: { customerText: inbound.content ?? '' },
    })
    return
  }
  const [inbox] = await db
    .select({ channel: inboxes.channel })
    .from(inboxes)
    .where(eq(inboxes.id, conversation.inboxId))
  // The AI's first message in a chat says it is an AI, when the shop has that on (Settings → AI profile).
  const settings = await getAiSettingsCached(db)
  const firstMessage = settings.saysItsAi && !(await aiSpokeIn(db, conversationId))
  const note = [askedForPerson ? HANDED_TO_TEAM : signals, firstMessage ? AI_NOTICE_NOTE : undefined]
    .filter(Boolean)
    .join('\n')
  let reply: Awaited<ReturnType<typeof generateReply>>
  try {
    reply = await generateReply({
      conversationId,
      contactId: conversation.contactId,
      channel: inbox?.channel,
      note: note || undefined,
      runKey: `reply:${inbound.id}`,
      joinable: true,
    })
  } catch (err) {
    // Every model in the agent's fallback list failed (provider down, key out of credit): a person replies instead
    // of the customer hearing nothing, and the job isn't retried, which would run the AI's actions again.
    log.error('[ai] reply failed', { conversationId, error: err })
    return handOver(
      db,
      conversationId,
      'ai-error',
      'The AI couldn’t reply just now (its model didn’t answer), so a person needs to reply.',
    )
  }
  const { photos, cards, traceId, memoryMessageId, blocked, stuck, agentKey, artifactRunId } = reply
  let { text } = reply

  if (stuck) return handOver(db, conversationId, 'stuck', blocked ?? 'The AI got stuck.')
  if (blocked) {
    return handOver(
      db,
      conversationId,
      'guardrail',
      'The AI’s reply failed a guardrail even after a fix, so a person needs to reply.',
    )
  }
  // The agent may have handed over during the run; a handover reply is still sent to the customer. An empty reply
  // with the AI still on means it ran out of steps without answering: a person takes it rather than silence.
  if (!text.trim() && photos.length === 0) {
    const [now] = await db
      .select({ aiEnabled: conversations.aiEnabled })
      .from(conversations)
      .where(eq(conversations.id, conversationId))
    if (now?.aiEnabled) {
      return handOver(db, conversationId, 'ai-error', 'The AI couldn’t finish a reply, so a person needs to reply.')
    }
    return
  }
  // The customer wrote again while the AI was thinking and the reply couldn't take it in; that message's job answers
  // everything. Messages the reply took in are answered by it.
  if (await hasNewerCustomerMessage(db, conversationId, inbound.id, reply.joined)) return

  if (firstMessage && text.trim()) {
    const [shop] = await db.select({ name: workspaceSettings.name }).from(workspaceSettings)
    text = await withAiNotice(text, aiNoticeLine(shop?.name || 'The shop', settings.assistantName || undefined))
  }

  // Sent now, or held as a draft for a teammate when the shop approves replies first (AI permissions).
  await deliverAiMessage(db, boss, {
    kind: 'reply',
    conversationId,
    text,
    photos,
    cards,
    traceId,
    memoryMessageId,
    agentKey,
    artifactRunId,
  })
}

/**
 * Subject and threading headers for a reply: "Re:" the latest email in the conversation (theirs or ours),
 * so it lands in the same thread in the customer's mail app.
 */
async function emailThread(db: Db, conversationId: string, messageId: string) {
  const [last] = await db
    .select({ email: messages.email })
    .from(messages)
    .where(and(eq(messages.conversationId, conversationId), ne(messages.id, messageId), isNotNull(messages.email)))
    .orderBy(desc(messages.createdAt))
    .limit(1)
  if (!last?.email) {
    const [shop] = await db.select({ name: workspaceSettings.name }).from(workspaceSettings)
    return { subject: `Message from ${shop?.name ?? 'us'}` }
  }
  const { subject, messageId: parent, references = [] } = last.email
  return {
    subject: /^re:/i.test(subject) ? subject : `Re: ${subject}`,
    inReplyTo: parent,
    references: [...references, parent].slice(-20),
  }
}

/** Delivers one pending outbound message through its channel. */
/** A send failed because the account can't send: the channel shows why, and Inbox gets a red dot. */
async function markBroken(db: Db, inbox: typeof inboxes.$inferSelect, message: string) {
  if (inbox.channel === 'email') return // the mailbox check keeps its own lastError
  const problem = { message, at: new Date().toISOString() }
  await db
    .update(inboxes)
    .set({ config: sql`${inboxes.config} || ${JSON.stringify({ problem })}::jsonb` })
    .where(eq(inboxes.id, inbox.id))
}

/** A send worked, so an earlier problem is over. */
async function markWorking(db: Db, inbox: typeof inboxes.$inferSelect) {
  if (!('problem' in inbox.config)) return
  await db
    .update(inboxes)
    .set({ config: sql`${inboxes.config} - 'problem'` })
    .where(eq(inboxes.id, inbox.id))
}

/** This run's only job once a customer asked for a person: the chat is already with the team. */
const HANDED_TO_TEAM =
  '[The customer asked to talk to a person and the chat is now with the team. Reply in one short, friendly line, in their language, that a teammate will reply soon. Use no tools and promise nothing else.]'

export async function processSend(db: Db, adapters: Adapters, messageId: string) {
  const [row] = await db
    .select({ message: messages, inbox: inboxes, conversation: conversations })
    .from(messages)
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .innerJoin(inboxes, eq(inboxes.id, conversations.inboxId))
    .where(eq(messages.id, messageId))
  if (row?.message.status !== 'pending') return

  // A phone number before a WhatsApp business-scoped user ID: both reach the customer, the number works everywhere.
  const [identity] = await db
    .select({ externalId: contactIdentities.externalId })
    .from(contactIdentities)
    .where(
      and(
        eq(contactIdentities.contactId, row.conversation.contactId),
        eq(contactIdentities.channel, row.inbox.channel),
      ),
    )
    .orderBy(sql`${contactIdentities.externalId} ~ '^[0-9]+$' desc`)
  if (!identity) throw new Error(`no ${row.inbox.channel} identity for contact ${row.conversation.contactId}`)

  // Free-form messages are only allowed inside the 24-hour window; templates come later.
  const adapter = await adapterFor(db, adapters, row.inbox.channel, row.inbox.externalAccountId)
  if (!adapter) {
    await db
      .update(messages)
      .set({
        status: 'failed',
        error: `${row.inbox.channel} is not connected: add its access token in Settings → Channels`,
      })
      .where(eq(messages.id, messageId))
    return
  }

  const { template } = row.message
  // Templates are exactly what Meta allows after the window; everything else waits for the customer.
  if (!template && row.conversation.windowExpiresAt && row.conversation.windowExpiresAt < new Date()) {
    await db
      .update(messages)
      .set({ status: 'failed', error: '24-hour window closed; a template message is required' })
      .where(eq(messages.id, messageId))
    return
  }

  // Each part the channel takes is saved before the next is sent, so a retry carries on where the send stopped
  // instead of sending the customer the same photos (or the whole message) again.
  let done = row.message.sentParts
  let externalId = row.message.externalId ?? ''
  const part = async (send: () => Promise<{ externalId: string } | undefined>) => {
    if (done > 0) {
      done--
      return
    }
    const sent = await send()
    externalId = sent?.externalId || externalId
    await db
      .update(messages)
      .set({ sentParts: sql`${messages.sentParts} + 1`, ...(externalId ? { externalId } : {}) })
      .where(eq(messages.id, messageId))
  }
  const finish = async () => {
    await db.update(messages).set({ status: 'sent', error: null }).where(eq(messages.id, messageId))
    await markWorking(db, row.inbox)
    // Website chat: a visitor who has left gets the reply by email, if they gave one.
    if (row.inbox.channel === 'widget') await emailAwayVisitor(db, row.conversation.id, row.message.content)
  }

  try {
    const target = { accountId: row.inbox.externalAccountId, to: identity.externalId }
    // The customer gets short links that count opens; the team keeps seeing the links as written.
    let content = await trackLinks(db, {
      id: messageId,
      conversationId: row.conversation.id,
      contactId: row.conversation.contactId,
      text: row.message.content,
    })
    // An artifact on a channel that can't draw its card: this message is its next step, the choices to tap as
    // buttons, a list or quick replies, or written out to reply with (email).
    let choices: { id: string; label: string }[] | null = null
    const runId = row.message.artifactRunId
    const card = runId && row.inbox.channel !== 'widget' ? (await artifactCards(db, [runId])).get(runId) : undefined
    if (card) {
      const step = artifactStepMessage(card, content)
      content = step.text
      choices = step.choices
      if (choices && !adapter.sendChoices) content = `${content}\n\n${choicesAsText(choices)}`
    } else if (row.message.choices?.length && row.inbox.channel !== 'widget') {
      // A message with its own choices ("Was this helpful?"): buttons where the channel has them, else written out.
      choices = row.message.choices
      if (!adapter.sendChoices) content = `${content}\n\n${choicesAsText(choices)}`
    }
    if (adapter.sendEmail) {
      const thread = await emailThread(db, row.conversation.id, messageId)
      const files = await Promise.all(
        row.message.attachments
          .filter((a) => a.url)
          .map(async (a) => ({ ...(await readUpload(a.url ?? '')), name: a.name })),
      )
      await part(async () => {
        const sent = await adapter.sendEmail?.({ ...target, ...thread, text: content, files })
        // Threading headers with the sent mail's id, kept even if this send is retried.
        if (sent) {
          await db
            .update(messages)
            .set({ email: { ...thread, messageId: sent.externalId } })
            .where(eq(messages.id, messageId))
        }
        return sent
      })
      return finish()
    }
    if (template) {
      const send = adapter.sendTemplate
      if (!send) throw new Error(`${row.inbox.channel} does not support templates`)
      await part(() => send({ ...target, ...template }))
      return finish()
    }
    const sendChoices = adapter.sendChoices
    if (choices && sendChoices) {
      const asked = choices
      await part(() => sendChoices({ ...target, text: content, choices: asked }))
      return finish()
    }
    const { attachments } = row.message
    const cards = attachments.flatMap((a) => a.card ?? [])
    const sendCards = adapter.sendCards
    if (cards.length && sendCards) {
      // A channel that can't show cards answers null: the photos below go instead.
      let shown = true
      await part(async () => {
        const sent = await sendCards({ ...target, text: content, cards })
        shown = Boolean(sent)
        return sent ?? undefined
      })
      if (shown) return finish()
      await db.update(messages).set({ sentParts: 0 }).where(eq(messages.id, messageId))
      done = 0
    }
    const files = adapter.sendMedia ? attachments.filter((a) => a.url) : []
    // Photos first, the text as the caption of the last one when it fits, like a person sharing photos. A card
    // that can't be shown as one goes as its photo, captioned with its name, price and page.
    // Audio can't carry a caption on WhatsApp, so a reply ending in a voice file sends its words on their own.
    const captioned = files.at(-1)?.type !== 'audio'
    const caption = content && content.length <= MAX_CAPTION && captioned ? content : undefined
    for (const [i, file] of files.entries()) {
      const last = i === files.length - 1
      await part(async () =>
        adapter.sendMedia?.({
          ...target,
          type: MEDIA_TYPES.find((t) => t === file.type) ?? 'document',
          file: { ...(await readUpload(file.url ?? '')), name: file.name },
          path: file.url ?? '',
          caption: file.card ? cardCaption(file.card) : last ? caption : undefined,
        }),
      )
    }
    if (content && (files.length === 0 || !caption || files.at(-1)?.card)) {
      await part(() => adapter.sendText({ ...target, text: content }))
    }
    // Clients that read files back themselves (the widget) still need an id for an image-only message.
    if (!externalId) await part(() => adapter.sendText({ ...target, text: content }))
    await finish()
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err)
    if (err instanceof ChannelError && err.accountBroken) await markBroken(db, row.inbox, error)
    if (err instanceof ChannelError && err.permanent) {
      await db.update(messages).set({ status: 'failed', error }).where(eq(messages.id, messageId))
      return
    }
    await db.update(messages).set({ error }).where(eq(messages.id, messageId))
    throw err // let pg-boss retry
  }
}
