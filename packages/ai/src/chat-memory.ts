import { and, asc, conversations, type Db, desc, eq, gt, inArray, messages, ne } from '@harbor/db'
import type { MastraMemory } from '@mastra/core/memory'
import { Memory } from '@mastra/memory'
import { skillResultRedactor } from '@mastra/memory/hooks'
import { describeFiles } from './history.ts'
import { shopModel } from './model.ts'

/**
 * The AI's memory of each chat: a Mastra thread per conversation (resource = the customer) with Observational
 * Memory, which turns older messages into dated notes so long chats stay in view. Our messages table stays the
 * record of what was said; syncChat copies it into the thread before each reply. Storage comes from the Mastra
 * instance the sales agent is registered on.
 */
export const chatMemory = new Memory({
  options: {
    observationalMemory: {
      // The shop's own model and saved key. Left on "auto", the observer picks a model by id and its key from env.
      model: shopModel,
      // Shop chats are short next to coding sessions; start observing well before the 30k-token default.
      // If the note-taking model fails after its retries, the customer's reply still goes out and the unread
      // messages wait for the next turn; the default ('abort') would cancel the reply.
      observation: { messageTokens: 6_000, failurePolicy: 'continue' },
      reflection: { failurePolicy: 'continue' },
      // A customer back after a pause ("2 days later") is marked, for the reply and for the notes' dates.
      temporalMarkers: true,
      // Once the provider's prompt cache has gone cold (a quiet chat), or a backup model takes over, the next reply
      // reads the notes instead of the full recent messages: it costs less either way.
      activateAfterIdle: 'auto',
      activateOnProviderChange: true,
      // The shop's skills the AI read stay out of the notes (only that it read them is kept).
      hooks: { beforeObservation: skillResultRedactor() },
    },
  },
})

/** How far back the thread is checked for AI replies that were never sent (rejected or replaced drafts). */
const RECONCILE_MS = 3 * 24 * 60 * 60_000
/** Messages copied per sync; a chat that went unanswered for longer catches up over a few replies. */
const SYNC_BATCH = 500

type ThreadMessage = Parameters<typeof chatMemory.saveMessages>[0]['messages'][number]

/**
 * Brings the chat's memory thread up to date with our messages table: copies messages added since the last sync
 * (customer messages as the user, the shop's as the assistant, teammates marked as such) under their own ids, so
 * nothing is stored twice, and removes AI replies the thread holds but the customer never received.
 */
export async function syncChat(db: Db, memory: MastraMemory, conversationId: string, contactId: string) {
  const [chat] = await db
    .select({ syncedAt: conversations.memorySyncedAt })
    .from(conversations)
    .where(eq(conversations.id, conversationId))
  if (!chat) return
  if (!(await memory.getThreadById({ threadId: conversationId }))) {
    await memory.createThread({ threadId: conversationId, resourceId: contactId })
  }

  const rows = await db
    .select({
      id: messages.id,
      senderType: messages.senderType,
      content: messages.content,
      attachments: messages.attachments,
      createdAt: messages.createdAt,
    })
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, conversationId),
        eq(messages.isPrivate, false),
        ne(messages.senderType, 'system'),
        chat.syncedAt ? gt(messages.createdAt, chat.syncedAt) : undefined,
      ),
    )
    .orderBy(asc(messages.createdAt))
    .limit(SYNC_BATCH)
  const fresh = rows.flatMap((m): ThreadMessage[] => {
    const fromCustomer = m.senderType === 'contact'
    const text = [
      m.senderType === 'user' ? '[Sent by a teammate]' : '',
      describeFiles(m.attachments, fromCustomer),
      m.content.trim(),
    ]
      .filter(Boolean)
      .join('\n')
    if (!text) return []
    return [
      {
        id: m.id,
        role: fromCustomer ? 'user' : 'assistant',
        threadId: conversationId,
        resourceId: contactId,
        createdAt: m.createdAt,
        content: { format: 2, parts: [{ type: 'text', text }] },
      },
    ]
  })
  if (fresh.length) await memory.saveMessages({ messages: fresh })
  const last = rows.at(-1)
  if (last) {
    await db.update(conversations).set({ memorySyncedAt: last.createdAt }).where(eq(conversations.id, conversationId))
  }

  // AI replies the thread holds that never reached our table: drafts a teammate rejected or that a newer draft
  // replaced. An approved draft is sent under the same id and comes back in a later sync with its final text.
  const { messages: recent } = await memory.recall({
    threadId: conversationId,
    perPage: 100,
    filter: { dateRange: { start: new Date(Date.now() - RECONCILE_MS) } },
  })
  // Customer messages that joined a running reply (join-reply.ts) are in the thread as Mastra's copy; ours, synced
  // above under our message id, takes its place.
  const joined = recent.filter((m) => m.role === 'signal' && isJoinedSignal(m)).map((m) => m.id)
  if (joined.length) await memory.deleteMessages(joined)
  const replies = recent.filter((m) => m.role === 'assistant').map((m) => m.id)
  if (replies.length === 0) return
  const kept = await db.select({ id: messages.id }).from(messages).where(inArray(messages.id, replies))
  const known = new Set(kept.map((k) => k.id))
  const unsent = replies.filter((id) => !known.has(id))
  if (unsent.length) await memory.deleteMessages(unsent)
}

/** A customer message that joined a running reply (its metadata is set by joinRunningReply). */
function isJoinedSignal(m: { content: unknown }) {
  const meta = (m.content as { metadata?: { signal?: { metadata?: { joinedMessageId?: unknown } } } }).metadata
  return typeof meta?.signal?.metadata?.joinedMessageId === 'string'
}

/** Deletes the memory threads of deleted chats, so a deleted customer is gone from the AI's memory too. */
export async function forgetChats(memory: MastraMemory, conversationIds: string[]) {
  for (const id of conversationIds) await memory.deleteThread(id).catch(() => undefined)
}

/** The chat's newest customer-visible message as model input, under its own id (already in the thread). */
export async function latestMessage(db: Db, conversationId: string) {
  const [m] = await db
    .select({
      id: messages.id,
      senderType: messages.senderType,
      content: messages.content,
      attachments: messages.attachments,
    })
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, conversationId),
        eq(messages.isPrivate, false),
        ne(messages.senderType, 'system'),
      ),
    )
    .orderBy(desc(messages.createdAt))
    .limit(1)
  if (!m) return undefined
  const fromCustomer = m.senderType === 'contact'
  const content = [describeFiles(m.attachments, fromCustomer), m.content.trim()].filter(Boolean).join('\n')
  return { id: m.id, role: fromCustomer ? ('user' as const) : ('assistant' as const), content }
}
