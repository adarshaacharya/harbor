import {
  type AiPermissions,
  type ApprovalKind,
  type Channel,
  DEFAULT_GUARDRAILS,
  DEFAULT_PERMISSIONS,
  QUEUES,
  type SendMessageJob,
} from '@omni/shared'
import { and, eq } from 'drizzle-orm'
import { getAiSettings } from './ai.ts'
import type { Db } from './index.ts'
import { notifyTeam } from './notifications.ts'
import { approvals, conversations, inboxes, messages } from './schema.ts'

/** Anything that can queue a job (pg-boss, or a stand-in in tests). */
export type Queue = { send(name: string, data: object, options?: object): Promise<unknown> }

/** The shop's AI permissions, with defaults for anything not saved yet. */
export async function getPermissions(db: Db): Promise<AiPermissions> {
  const saved = (await getAiSettings(db)).permissions
  return {
    ...DEFAULT_PERMISSIONS,
    ...saved,
    // Settings saved before guardrails existed get the defaults for the new ones.
    guardrails: { ...DEFAULT_GUARDRAILS, ...saved?.guardrails },
  }
}

const mimeOf = (url: string) =>
  url.endsWith('.png')
    ? 'image/png'
    : url.endsWith('.webp')
      ? 'image/webp'
      : url.endsWith('.gif')
        ? 'image/gif'
        : 'image/jpeg'

/** Saves an AI message to a customer and queues it to go out. */
export async function sendAiMessage(
  db: Db,
  queue: Queue,
  input: {
    conversationId: string
    text: string
    photos?: string[]
    traceId?: string | null
    senderUserId?: string
    /** The id the AI's memory gave this reply, so both stores share one id (see chat-memory.ts). */
    id?: string
  },
) {
  const [sent] = await db
    .insert(messages)
    .values({
      ...(input.id ? { id: input.id } : {}),
      conversationId: input.conversationId,
      direction: 'outbound',
      senderType: input.senderUserId ? 'user' : 'ai',
      senderUserId: input.senderUserId,
      content: input.text,
      aiTraceId: input.traceId ?? null,
      attachments: (input.photos ?? []).map((url) => ({ type: 'image', url, mimeType: mimeOf(url) })),
      status: 'pending',
    })
    .returning({ id: messages.id })
  if (!sent) return undefined
  await db.update(conversations).set({ lastMessageAt: new Date() }).where(eq(conversations.id, input.conversationId))
  await queue.send(QUEUES.sendMessage, { messageId: sent.id } satisfies SendMessageJob, { retryLimit: 3 })
  return sent.id
}

/** Holds something the AI wants to do until a teammate approves it, and tells the team. */
export async function requestApproval(
  db: Db,
  input: {
    kind: ApprovalKind
    conversationId: string
    summary: string
    text?: string
    photos?: string[]
    payload?: Record<string, unknown>
    goalId?: string
    traceId?: string | null
  },
) {
  // A newer draft replaces an older one for the same chat, so the team only sees the latest.
  if (input.kind === 'reply' || input.kind === 'nudge') {
    await db
      .update(approvals)
      .set({ status: 'rejected', decidedAt: new Date() })
      .where(
        and(
          eq(approvals.conversationId, input.conversationId),
          eq(approvals.kind, input.kind),
          eq(approvals.status, 'pending'),
        ),
      )
  }
  const [row] = await db
    .insert(approvals)
    .values({
      kind: input.kind,
      conversationId: input.conversationId,
      summary: input.summary,
      text: input.text ?? null,
      photos: input.photos ?? [],
      payload: input.payload ?? {},
      goalId: input.goalId,
      aiTraceId: input.traceId ?? null,
    })
    .returning()
  await notifyTeam(db, { kind: 'approval', conversationId: input.conversationId, actorType: 'ai', body: input.summary })
  return row
}

/**
 * The AI's message to a customer: sent now, or held as a draft when the shop wants to approve that kind of
 * message first ("reply" for answers, "nudge" for follow-ups and goals). Returns what happened.
 */
async function channelOf(db: Db, conversationId: string) {
  const [row] = await db
    .select({ channel: inboxes.channel })
    .from(conversations)
    .innerJoin(inboxes, eq(inboxes.id, conversations.inboxId))
    .where(eq(conversations.id, conversationId))
  return row?.channel
}

export async function deliverAiMessage(
  db: Db,
  queue: Queue,
  input: {
    kind: 'reply' | 'nudge'
    conversationId: string
    text: string
    photos?: string[]
    traceId?: string | null
    goalId?: string
    /** See sendAiMessage. Kept on a held draft so the approved message gets the same id. */
    memoryMessageId?: string
  },
) {
  const permissions = await getPermissions(db)
  const mode = input.kind === 'reply' ? permissions.replies : permissions.nudges
  // Replies on a drafts-only channel wait for a teammate even when replies are on auto.
  const draftsHere =
    input.kind === 'reply' &&
    permissions.draftChannels.length > 0 &&
    permissions.draftChannels.includes((await channelOf(db, input.conversationId)) as Channel)
  if (mode === 'ask' || draftsHere) {
    const approval = await requestApproval(db, {
      kind: input.kind,
      conversationId: input.conversationId,
      summary: input.text.slice(0, 160),
      text: input.text,
      photos: input.photos,
      goalId: input.goalId,
      traceId: input.traceId,
      payload: input.memoryMessageId ? { memoryMessageId: input.memoryMessageId } : undefined,
    })
    return { held: true as const, approvalId: approval?.id }
  }
  const messageId = await sendAiMessage(db, queue, { ...input, id: input.memoryMessageId })
  return { held: false as const, messageId }
}
