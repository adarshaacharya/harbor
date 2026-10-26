import { type ChatTurn, generateReply } from '@omni/ai'
import { ChannelError } from '@omni/channels'
import {
  and,
  contactIdentities,
  conversations,
  type Db,
  desc,
  eq,
  getAiSettingsCached,
  gt,
  inboxes,
  isNotNull,
  messages,
  ne,
  sql,
  workspaceSettings,
} from '@omni/db'
import { type Attachment, attachmentLabel, QUEUES, type SendMessageJob } from '@omni/shared'
import { mimeTypeOf, readUpload } from '@omni/storage'
import type { PgBoss } from 'pg-boss'
import type { Adapters } from './inbound.ts'

const HISTORY_LIMIT = 30
// WhatsApp captions are capped at 1024 characters; longer text goes as its own message.
const MAX_CAPTION = 1024

/** "[Customer sent a photo]" / "[Sent 2 photos]": the model cannot see files, but should know they were there. */
function describeFiles(attachments: Attachment[], fromCustomer: boolean) {
  if (attachments.length === 0) return ''
  const label = attachmentLabel(attachments[0]?.type ?? '').toLowerCase()
  const what = attachments.length === 1 ? `a ${label}` : `${attachments.length} ${label}s`
  return fromCustomer ? `[Customer sent ${what}]` : `[Sent ${what}]`
}

/** The latest part of the chat, oldest first. Notes and activity lines stay out. */
export async function chatHistory(db: Db, conversationId: string): Promise<ChatTurn[]> {
  const rows = await db
    .select({ senderType: messages.senderType, content: messages.content, attachments: messages.attachments })
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, conversationId),
        eq(messages.isPrivate, false),
        ne(messages.senderType, 'system'),
      ),
    )
    .orderBy(desc(messages.createdAt))
    .limit(HISTORY_LIMIT)
  return rows
    .reverse()
    .map((m): ChatTurn => {
      const fromCustomer = m.senderType === 'contact'
      const content = [describeFiles(m.attachments, fromCustomer), m.content.trim()].filter(Boolean).join('\n')
      return { role: fromCustomer ? 'user' : 'assistant', content }
    })
    .filter((m) => m.content)
}

async function hasNewerCustomerMessage(db: Db, conversationId: string, after: Date) {
  const [newer] = await db
    .select({ id: messages.id })
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, conversationId),
        eq(messages.senderType, 'contact'),
        gt(messages.createdAt, after),
      ),
    )
    .limit(1)
  return Boolean(newer)
}

/** Runs the AI agent for one inbound message and queues its reply. */
export async function processAiReply(db: Db, boss: PgBoss, conversationId: string, messageId: string) {
  const [conversation] = await db.select().from(conversations).where(eq(conversations.id, conversationId))
  const [inbound] = await db.select().from(messages).where(eq(messages.id, messageId))
  if (!conversation?.aiEnabled || !inbound) return
  // The master switch in Settings → AI assistant turns the AI off on every channel.
  if (!(await getAiSettingsCached(db)).enabled) return

  // When the customer sends several messages in a row, only the job for the newest one answers them all.
  if (await hasNewerCustomerMessage(db, conversationId, inbound.createdAt)) return

  const history = await chatHistory(db, conversationId)
  if (history.at(-1)?.role !== 'user') return // someone already answered
  const [inbox] = await db
    .select({ channel: inboxes.channel })
    .from(inboxes)
    .where(eq(inboxes.id, conversation.inboxId))
  const { text, photos } = await generateReply({
    conversationId,
    contactId: conversation.contactId,
    channel: inbox?.channel,
    history,
  })

  // The agent may have handed over during the run; a handover reply is still sent to the customer.
  if (!text.trim() && photos.length === 0) return
  // The customer wrote again while the AI was thinking; that message's job answers everything.
  if (await hasNewerCustomerMessage(db, conversationId, inbound.createdAt)) return

  const [reply] = await db
    .insert(messages)
    .values({
      conversationId,
      direction: 'outbound',
      senderType: 'ai',
      content: text,
      attachments: photos.map((url) => ({ type: 'image', url, mimeType: mimeTypeOf(url) })),
      status: 'pending',
    })
    .returning({ id: messages.id })
  if (!reply) return

  await db.update(conversations).set({ lastMessageAt: new Date() }).where(eq(conversations.id, conversationId))
  await boss.send(QUEUES.sendMessage, { messageId: reply.id } satisfies SendMessageJob, { retryLimit: 3 })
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
  const adapter = adapters[row.inbox.channel]
  if (!adapter) throw new Error(`no adapter for ${row.inbox.channel}`)

  const { template } = row.message
  // Templates are exactly what Meta allows after the window; everything else waits for the customer.
  if (!template && row.conversation.windowExpiresAt && row.conversation.windowExpiresAt < new Date()) {
    await db
      .update(messages)
      .set({ status: 'failed', error: '24-hour window closed; a template message is required' })
      .where(eq(messages.id, messageId))
    return
  }

  try {
    const target = { accountId: row.inbox.externalAccountId, to: identity.externalId }
    if (adapter.sendEmail) {
      const thread = await emailThread(db, row.conversation.id, messageId)
      const files = await Promise.all(
        row.message.attachments
          .filter((a) => a.url)
          .map(async (a) => ({ ...(await readUpload(a.url ?? '')), name: a.name })),
      )
      const { externalId } = await adapter.sendEmail({ ...target, ...thread, text: row.message.content, files })
      await db
        .update(messages)
        .set({ status: 'sent', externalId, error: null, email: { ...thread, messageId: externalId } })
        .where(eq(messages.id, messageId))
      return
    }
    if (template) {
      if (!adapter.sendTemplate) throw new Error(`${row.inbox.channel} does not support templates`)
      const { externalId } = await adapter.sendTemplate({ ...target, ...template })
      await db.update(messages).set({ status: 'sent', externalId, error: null }).where(eq(messages.id, messageId))
      return
    }
    const { content, attachments } = row.message
    const files = adapter.sendMedia ? attachments.filter((a) => a.url) : []
    // Photos first, the text as the caption of the last one when it fits, like a person sharing photos.
    const caption = content && content.length <= MAX_CAPTION ? content : undefined
    let externalId = ''
    for (const [i, file] of files.entries()) {
      const last = i === files.length - 1
      const sent = await adapter.sendMedia?.({
        ...target,
        type: file.type === 'image' ? 'image' : 'document',
        file: { ...(await readUpload(file.url ?? '')), name: file.name },
        path: file.url ?? '',
        caption: last ? caption : undefined,
      })
      externalId = sent?.externalId ?? externalId
    }
    if (content && (files.length === 0 || !caption)) {
      externalId = (await adapter.sendText({ ...target, text: content })).externalId
    }
    // Clients that read files back themselves (the widget) still need an id for an image-only message.
    if (!externalId) externalId = (await adapter.sendText({ ...target, text: content })).externalId
    await db.update(messages).set({ status: 'sent', externalId, error: null }).where(eq(messages.id, messageId))
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err)
    if (err instanceof ChannelError && err.permanent) {
      await db.update(messages).set({ status: 'failed', error }).where(eq(messages.id, messageId))
      return
    }
    await db.update(messages).set({ error }).where(eq(messages.id, messageId))
    throw err // let pg-boss retry
  }
}
