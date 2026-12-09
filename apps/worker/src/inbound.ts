import {
  ASKS_FOR_PERSON_FROM,
  answerFromChat,
  decideOnMessage,
  followUpsOnReply,
  joinRunningReply,
  readDocument,
  readPhoto,
  readVideo,
  replyRunning,
  TRICK_FROM,
  transcribe,
} from '@harbor/ai'
import type { ChannelAdapter, InboundMessage } from '@harbor/channels'
import {
  aiOn,
  and,
  contactIdentities,
  contacts,
  conversations,
  type Db,
  desc,
  eq,
  getAiSettingsCached,
  ilike,
  inArray,
  inboxes,
  inShop,
  lte,
  messages,
  messageTemplates,
  recordRating,
  sendAiMessage,
  setBroadcastConsent,
  shopForAccount,
  sql,
  tagChatFromLink,
  webhookEvents,
  workspaceSettings,
} from '@harbor/db'
import { log } from '@harbor/log'
import {
  type AiReplyJob,
  type Attachment,
  type Channel,
  factValues,
  QUEUES,
  standardPhone,
  WINDOWED_CHANNELS,
  withFactSources,
} from '@harbor/shared'
import { mimeTypeOf, readUpload, saveUpload } from '@harbor/storage'
import type { PgBoss } from 'pg-boss'
import { adapterFor } from './channel-adapters.ts'
import { checkCodeMessage } from './chat-codes.ts'
import { processComment } from './comments.ts'
import { reactionAttachment, takeBackReactions } from './reactions.ts'
import { noteReceipts } from './receipts.ts'
import { routeInbound } from './routing.ts'
import { withSharedPosts } from './shared-posts.ts'

const WINDOW_MS = 24 * 60 * 60 * 1000
// WhatsApp allows up to 16 MB for video and 100 MB for documents; bigger files stay on the phone.
const MAX_MEDIA_BYTES = 25 * 1024 * 1024

export type Adapters = Partial<Record<Channel, ChannelAdapter>>

/**
 * Turns one stored webhook event into contacts, conversations and messages, then queues AI replies.
 * Messages and comments go to the shop that connected the account they were sent to. A Meta event was signed by
 * one shop's Meta app (`signedByShopId`) and touches only that shop: anything in it naming another shop's
 * account is dropped, and its receipts and template updates are matched inside that shop. Website chat and
 * email events come from our own code and carry no signer.
 */
export async function processInboundEvent(db: Db, boss: PgBoss, adapters: Adapters, eventId: string) {
  const [event] = await db.select().from(webhookEvents).where(eq(webhookEvents.id, eventId))
  if (!event || event.processedAt) return

  const adapter = adapters[event.source]
  if (!adapter) throw new Error(`no adapter for ${event.source}`)
  const signer = event.signedByShopId
  const inSigner = <T>(work: () => Promise<T>) => (signer ? inShop(signer, work) : work())
  for (const item of adapter.parseWebhook(event.payload)) {
    if (item.kind === 'message' || item.kind === 'comment') {
      const shop = await shopForAccount(db, item.channel, item.accountId)
      if (!shop) {
        log.warn(`[inbound] no shop has ${item.channel} account ${item.accountId} connected; dropped`)
        continue
      }
      if (signer && shop !== signer) {
        log.warn(
          `[inbound] ${item.channel} account ${item.accountId} belongs to another shop than the webhook's; dropped`,
        )
        continue
      }
      await inShop(shop, async () => {
        if (item.kind === 'comment') await processComment(db, adapters, item)
        else
          await processMessage(
            db,
            boss,
            (await adapterFor(db, adapters, item.channel, item.accountId)) ?? adapter,
            item,
          )
      })
      continue
    }
    if (item.kind === 'status') {
      // Receipts can arrive out of order; a late "delivered" must not undo "read".
      const earlier = { sent: ['pending'], delivered: ['pending', 'sent'] } as const
      const from = item.status === 'sent' || item.status === 'delivered' ? earlier[item.status] : undefined
      await inSigner(() =>
        db
          .update(messages)
          .set({ status: item.status, error: item.error ?? null })
          .where(and(eq(messages.externalId, item.externalId), from ? inArray(messages.status, [...from]) : undefined)),
      )
      continue
    }
    if (item.kind === 'read') {
      await inSigner(() => markReadUpTo(db, item.channel, item.from, item.watermark))
      continue
    }
    if (item.kind === 'template') {
      await inSigner(() =>
        db
          .update(messageTemplates)
          .set({ status: item.status, rejectedReason: item.reason ?? null, updatedAt: new Date() })
          .where(and(eq(messageTemplates.name, item.name), eq(messageTemplates.language, item.language))),
      )
    }
  }

  await db.update(webhookEvents).set({ processedAt: new Date() }).where(eq(webhookEvents.id, eventId))
}

/** One customer message, inside its shop. */
async function processMessage(db: Db, boss: PgBoss, adapter: ChannelAdapter, item: InboundMessage) {
  if (await alreadyStored(db, item.externalId)) return
  // A new reaction replaces their earlier one on that message. One taken back says nothing new: no message, no AI.
  if (item.reactionTo) {
    await takeBackReactions(db, item.reactionTo)
    if (!item.emoji) return
  }
  if (!item.contactName && adapter.lookupName && !(await knownSender(db, item))) {
    item.contactName = await adapter.lookupName(item.from)
  }
  const attachments =
    item.reactionTo && item.emoji
      ? [await reactionAttachment(db, item.reactionTo, item.emoji)]
      : await withReadings(db, await withSharedPosts(db, item, await collectAttachments(adapter, item)))
  const stored = await storeInboundMessage(db, item, attachments)
  // Blocked: kept for the record only. No AI, no alerts, no assignment (and no AI cost).
  if (stored?.blocked) return
  // A message from one of the shop's chat links ("… (ref K7Q2M)") tags the chat with where it came from.
  if (stored && item.text) await tagChatFromLink(db, stored.conversationId, item.text)
  // The ad they tapped to start this chat, for the team and the AI.
  if (stored && item.referral) {
    await db.update(conversations).set({ adReferral: item.referral }).where(eq(conversations.id, stored.conversationId))
  }
  // A bare STOP/START only changes broadcast consent; the AI does not answer it.
  const consent = stored ? await applyOptOut(db, stored.contactId, stored.conversationId, item.text) : false
  if (stored) {
    // Follow-ups that stop when the customer writes back end now, before the AI answers.
    await followUpsOnReply(stored.conversationId).catch((err) =>
      log.error('[follow-up] on reply', err instanceof Error ? err.message : err),
    )
    await noteReceipts(db, stored, attachments).catch((err) =>
      log.warn('[receipts] note failed:', err instanceof Error ? err.message : err),
    )
    // A one-time code typed back: checked here in code, before the AI answers.
    if (item.text) await checkCodeMessage(db, stored.conversationId, item.text)
  }
  // An answer to "Was this helpful?": recorded, and no AI reply follows it.
  if (
    stored &&
    !consent &&
    (await recordRating(db, {
      conversationId: stored.conversationId,
      contactId: stored.contactId,
      text: item.text,
      replyId: item.replyId,
    }))
  )
    return
  // A tap on an artifact's choices, or a reply that answers the step it's waiting on: the next step runs with no AI
  // and goes out as the next message (the website's card updates in place). Anything else, the AI answers, and so
  // does a tap that finishes a card handing back to it (after a compare, say).
  if (stored && !consent && item.channel !== 'widget') {
    const card = await answerFromChat({ conversationId: stored.conversationId, replyId: item.replyId, text: item.text })
    if (card && !card.continues) {
      await sendAiMessage(db, boss, { conversationId: stored.conversationId, text: '', artifactRunId: card.runId })
      return
    }
  }
  const hasContent = Boolean(item.text || attachments.length > 0)
  const aiAnswers = Boolean(stored?.aiEnabled) && aiOn(await getAiSettingsCached(db))
  // Chats the AI won't answer still get the Decisions model's labels and memory check; the reply job does it
  // for the rest, once the customer stops typing.
  if (stored && !consent && hasContent && !aiAnswers) await decideOnMessage(db, stored.conversationId, stored.messageId)
  // Text sent while the AI is still writing its reply joins that reply (join-reply.ts), unless the Decisions model
  // flags a trick or a request for a person: those take the reply job's checks. Photos and files need reading first.
  if (stored && aiAnswers && !consent && item.text.trim() && attachments.length === 0) {
    if (replyRunning(stored.conversationId)) {
      const checks = await decideOnMessage(db, stored.conversationId, stored.messageId)
      const flagged = (checks?.trick ?? 0) >= TRICK_FROM || (checks?.asksForPerson ?? 0) >= ASKS_FOR_PERSON_FROM
      if (!flagged) {
        await joinRunningReply({
          conversationId: stored.conversationId,
          contactId: stored.contactId,
          messageId: stored.messageId,
          text: item.text.trim(),
        }).catch((err) => log.warn('[ai] join reply failed', err instanceof Error ? err.message : err))
      }
    }
  }
  // Photos wake the AI too: it reads what the photo model saw, or asks what the customer is looking for. A message
  // that joined a reply still gets its job, which stops at once unless that reply was thrown away.
  if (stored?.aiEnabled && !consent && hasContent) {
    await boss.send(
      QUEUES.aiReply,
      { conversationId: stored.conversationId, messageId: stored.messageId } satisfies AiReplyJob,
      // A short wait lets a burst of customer messages land, so the AI answers them together.
      { retryLimit: 2, startAfter: 2 },
    )
  }
  if (stored && !consent) await routeInbound(db, boss, stored.conversationId, stored.aiEnabled)
}

const OPT_OUT = /^\s*(stop|unsubscribe)\s*[.!]?\s*$/i
const OPT_IN = /^\s*(start|subscribe)\s*[.!]?\s*$/i

/** "STOP" leaves broadcasts and "START" rejoins, as WhatsApp's business policy expects. Chats are unaffected. */
async function applyOptOut(db: Db, contactId: string, conversationId: string, text: string) {
  const optOut = OPT_OUT.test(text)
  if (!optOut && !OPT_IN.test(text)) return false
  await setBroadcastConsent(db, contactId, {
    optedOut: optOut,
    by: 'customer',
    how: optOut ? 'Replied STOP' : 'Replied START',
  })
  await db.insert(messages).values({
    conversationId,
    direction: 'outbound',
    senderType: 'system',
    content: optOut ? 'Opted out of broadcasts (replied STOP)' : 'Opted back in to broadcasts (replied START)',
    status: 'sent',
  })
  return true
}

async function knownSender(db: Db, m: InboundMessage) {
  const [row] = await db
    .select({ id: contactIdentities.id })
    .from(contactIdentities)
    .where(and(eq(contactIdentities.channel, m.channel), eq(contactIdentities.externalId, m.from)))
  return Boolean(row)
}

/** Everything we sent this customer on the channel up to the watermark has been read. */
async function markReadUpTo(db: Db, channel: Channel, from: string, watermark: Date) {
  await db
    .update(messages)
    .set({ status: 'read' })
    .where(
      and(
        eq(messages.direction, 'outbound'),
        inArray(messages.status, ['sent', 'delivered']),
        lte(messages.createdAt, watermark),
        inArray(
          messages.conversationId,
          db
            .select({ id: conversations.id })
            .from(conversations)
            .innerJoin(inboxes, and(eq(inboxes.id, conversations.inboxId), eq(inboxes.channel, channel)))
            .innerJoin(
              contactIdentities,
              and(
                eq(contactIdentities.contactId, conversations.contactId),
                eq(contactIdentities.channel, channel),
                eq(contactIdentities.externalId, from),
              ),
            ),
        ),
      ),
    )
}

async function alreadyStored(db: Db, externalId: string) {
  const [row] = await db.select({ id: messages.id }).from(messages).where(eq(messages.externalId, externalId))
  return Boolean(row)
}

/**
 * Voice notes get a transcript, photos a description and PDFs what they say (when set up), so the AI and the team
 * know what the customer sent.
 */
async function withReadings(db: Db, attachments: Attachment[]) {
  return Promise.all(
    attachments.map(async (a) => {
      if (!a.url) return a
      const audio = a.type === 'audio' || a.mimeType?.startsWith('audio/')
      const image = a.type === 'image' || (a.type !== 'sticker' && a.mimeType?.startsWith('image/'))
      const pdf = a.mimeType === 'application/pdf'
      const video = a.type === 'video' || a.mimeType?.startsWith('video/')
      if (!audio && !image && !pdf && !video) return a
      const file = await readUpload(a.url).catch(() => undefined)
      if (!file) return a
      if (audio) {
        const transcript = await transcribe(db, { ...file, name: a.name })
        return transcript ? { ...a, transcript } : a
      }
      if (pdf) {
        const document = await readDocument(db, file)
        return document ? { ...a, document } : a
      }
      if (video) {
        const seen = await readVideo(db, file)
        return seen ? { ...a, video: seen } : a
      }
      const photo = await readPhoto(db, file)
      return photo ? { ...a, photo } : a
    }),
  )
}

/** Stores the message's files under /uploads. A failed download keeps the channel's media id instead. */
async function collectAttachments(adapter: ChannelAdapter, m: InboundMessage): Promise<Attachment[]> {
  const images: Attachment[] = [
    ...(m.images ?? []).map((url) => ({ type: 'image', url, mimeType: mimeTypeOf(url) })),
    ...(m.files ?? []),
  ]
  if (!m.media) return images
  const file: Attachment = {
    type: m.type,
    mediaId: m.media.id,
    mimeType: m.media.mimeType,
    name: m.media.name,
    ...(m.emoji && { emoji: m.emoji }),
  }
  try {
    if (!adapter.downloadMedia) throw new Error(`${adapter.channel} cannot download media`)
    const { bytes, mimeType } = await adapter.downloadMedia(m.media.id, MAX_MEDIA_BYTES)
    file.url = await saveUpload(bytes, mimeType)
    file.mimeType = mimeType
  } catch (err) {
    log.warn(`[inbound] kept ${m.type} ${m.media.id} without a copy:`, err instanceof Error ? err.message : err)
  }
  return [...images, file]
}

async function storeInboundMessage(db: Db, m: InboundMessage, attachments: Attachment[]) {
  return db.transaction(async (tx) => {
    // Inbox: auto-created the first time a message arrives for a channel account.
    const [inbox] = await tx
      .insert(inboxes)
      .values({ channel: m.channel, externalAccountId: m.accountId, name: m.accountLabel ?? m.accountId })
      .onConflictDoUpdate({
        target: [inboxes.channel, inboxes.externalAccountId],
        set: { updatedAt: new Date() },
      })
      .returning()
    if (!inbox) throw new Error('inbox upsert failed')

    // Contact: found through its channel identity, or created with one. A WhatsApp customer can have two
    // (phone number and business-scoped user ID); either finds them, and both are kept.
    const ids = [...new Set([m.from, m.userId].filter((id): id is string => Boolean(id)))]
    const [identity] = await tx
      .select({ contactId: contactIdentities.contactId })
      .from(contactIdentities)
      .where(and(eq(contactIdentities.channel, m.channel), inArray(contactIdentities.externalId, ids)))
    let contactId = identity?.contactId
    if (!contactId && m.channel === 'email') {
      // A customer already known by this address (imported, or given in a chat) keeps one profile.
      const [known] = await tx.select({ id: contacts.id }).from(contacts).where(ilike(contacts.email, m.from)).limit(1)
      if (known) {
        contactId = known.id
        await tx.insert(contactIdentities).values({ contactId, channel: m.channel, externalId: m.from })
      }
    }
    // A phone number the customer typed themselves, in the standard form the shop's other numbers use.
    const givenPhone = m.contactPhone
      ? standardPhone(m.contactPhone, (await tx.select({ c: workspaceSettings.country }).from(workspaceSettings))[0]?.c)
      : null
    if (!contactId) {
      const given = {
        name: m.contactName ?? null,
        phone: m.channel === 'whatsapp' && /^\d+$/.test(m.from) ? m.from : givenPhone,
        email: m.channel === 'email' ? m.from : (m.contactEmail ?? null),
      }
      // Where each detail came from: this channel, from the customer.
      const sources = withFactSources(new Map(), factValues(given, {}), undefined, {
        channel: m.channel,
        at: new Date().toISOString(),
        by: 'customer',
      })
      const [contact] = await tx
        .insert(contacts)
        .values({ ...given, attributes: { sources } })
        .returning({ id: contacts.id })
      if (!contact) throw new Error('contact insert failed')
      contactId = contact.id
    } else if (m.contactEmail || givenPhone || (m.contactName && m.channel === 'widget')) {
      // Given again later (a new device, a cleared browser): fills what the profile lacks, never overwrites.
      await tx
        .update(contacts)
        .set({
          name: sql`coalesce(${contacts.name}, ${m.contactName ?? null})`,
          email: sql`coalesce(${contacts.email}, ${m.contactEmail ?? null})`,
          phone: sql`coalesce(${contacts.phone}, ${givenPhone})`,
        })
        .where(eq(contacts.id, contactId))
    }
    await tx
      .insert(contactIdentities)
      .values(ids.map((externalId) => ({ contactId, channel: m.channel, externalId })))
      .onConflictDoNothing()

    // A blocked customer's messages are kept, but their chat stays closed and nobody is woken for it.
    const [who] = await tx.select({ blockedAt: contacts.blockedAt }).from(contacts).where(eq(contacts.id, contactId))
    const blocked = Boolean(who?.blockedAt)

    // Conversation: one thread per customer per inbox, like the chat apps customers use.
    // A resolved one is reopened (the AI picks it up again) instead of starting a new thread.
    const [latest] = await tx
      .select()
      .from(conversations)
      .where(and(eq(conversations.inboxId, inbox.id), eq(conversations.contactId, contactId)))
      .orderBy(desc(conversations.lastMessageAt))
      .limit(1)
    let conversation = latest
    if (!conversation) {
      conversation = (
        await tx
          .insert(conversations)
          .values({ inboxId: inbox.id, contactId, ...(blocked ? { status: 'resolved', resolvedAt: new Date() } : {}) })
          .returning()
      ).at(0)
    } else if (conversation.status === 'resolved' && !blocked) {
      conversation =
        (
          await tx
            .update(conversations)
            .set({ status: 'open', resolvedAt: null })
            .where(eq(conversations.id, conversation.id))
            .returning()
        ).at(0) ?? conversation
      await tx.insert(messages).values({
        conversationId: conversation.id,
        direction: 'outbound',
        senderType: 'system',
        content: 'Reopened by a new customer message',
        status: 'sent',
        createdAt: new Date(m.timestamp.getTime() - 1),
      })
    }
    if (!conversation) throw new Error('conversation insert failed')

    const [message] = await tx
      .insert(messages)
      .values({
        conversationId: conversation.id,
        direction: 'inbound',
        senderType: 'contact',
        content: m.text,
        attachments,
        email: m.email,
        externalId: m.externalId,
        status: 'received',
        createdAt: m.timestamp,
      })
      .onConflictDoNothing()
      .returning({ id: messages.id })
    if (!message) return null // duplicate delivery from Meta

    await tx
      .update(conversations)
      .set({
        lastMessageAt: m.timestamp,
        // The customer writing brings a snoozed chat back.
        snoozedUntil: null,
        windowExpiresAt: WINDOWED_CHANNELS.includes(m.channel) ? new Date(m.timestamp.getTime() + WINDOW_MS) : null,
      })
      .where(eq(conversations.id, conversation.id))

    return {
      contactId,
      conversationId: conversation.id,
      messageId: message.id,
      aiEnabled: inbox.aiEnabled && conversation.aiEnabled,
      blocked,
    }
  })
}
