import {
  type AiPermissions,
  ALWAYS_ALLOW,
  type AlwaysAllowKey,
  type ApprovalItem,
  type ApprovalKind,
  askExpiresAt,
  DEFAULT_GUARDRAILS,
  DEFAULT_PERMISSIONS,
  type ProductCard,
  QUEUES,
  riskOfKind,
  type SendMessageJob,
  undoOfKind,
} from '@harbor/shared'
import { and, desc, eq, gt, inArray, isNull, type SQL, sql } from 'drizzle-orm'
import { getAiSettings } from './ai.ts'
import { logAiActivity } from './ai-activity.ts'
import { allowOptionsOf } from './allow-rules.ts'
import type { Db } from './index.ts'
import { notifyTeam } from './notifications.ts'
import { citeRule } from './rule-citation.ts'
import { allowRules, approvals, conversations, inboxes, messages, users } from './schema.ts'

/** Anything that can queue a job (pg-boss, or a stand-in in tests). */
export type Queue = { send(name: string, data: object, options?: object): Promise<unknown> }

/** The AI permissions as the owner set them on the page, with defaults for anything not saved yet. */
export async function getSavedPermissions(db: Db): Promise<AiPermissions> {
  const saved = (await getAiSettings(db)).permissions
  return {
    ...DEFAULT_PERMISSIONS,
    ...saved,
    // Settings saved before guardrails existed get the defaults for the new ones.
    guardrails: { ...DEFAULT_GUARDRAILS, ...saved?.guardrails },
  }
}

/**
 * The shop's AI permissions in force now. A wider yes the owner gave from a card for
 * the sales agent ("Always allow" until a date) turns that "Ask me" to Auto while it lasts; "Never" stays never.
 */
export async function getPermissions(db: Db): Promise<AiPermissions> {
  const permissions = await getSavedPermissions(db)
  const ruled = await db
    .select({ action: allowRules.action })
    .from(allowRules)
    .where(and(eq(allowRules.scope, 'agent'), eq(allowRules.scopeId, 'sales'), gt(allowRules.until, new Date())))
  for (const { action } of ruled) {
    const key = action as AlwaysAllowKey
    if (Object.values(ALWAYS_ALLOW).includes(key) && permissions[key] === 'ask') permissions[key] = 'auto'
  }
  return permissions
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
    /** Photos sent as product cards, by photo. */
    cards?: Record<string, ProductCard>
    traceId?: string | null
    senderUserId?: string
    /** The id the AI's memory gave this reply, so both stores share one id (see chat-memory.ts). */
    id?: string
    /** Which customer agent wrote it (agents.key); the sales agent when not given. */
    agentKey?: string
    /** The artifact it opens: its card is drawn with the message. */
    artifactRunId?: string
    /** Choices to tap under it; the tapped id comes back as the reply. */
    choices?: { id: string; label: string }[]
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
      agentKey: input.senderUserId ? null : (input.agentKey ?? 'sales'),
      content: input.text,
      aiTraceId: input.traceId ?? null,
      artifactRunId: input.artifactRunId ?? null,
      choices: input.choices ?? null,
      attachments: (input.photos ?? []).map((url) => ({
        type: 'image',
        url,
        mimeType: mimeOf(url),
        ...(input.cards?.[url] ? { card: input.cards[url] } : {}),
      })),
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
    /** The chat it's about; none for a comment that has no chat yet. */
    conversationId: string | null
    summary: string
    text?: string
    photos?: string[]
    payload?: Record<string, unknown>
    goalId?: string
    traceId?: string | null
    /** The line of the shop's rules the agent says it followed, quoted; kept only when it really is in a skill. */
    rule?: string
  },
) {
  // A newer draft replaces an older one for the same chat, so the team only sees the latest.
  if (input.kind === 'reply' || input.kind === 'nudge') {
    await db
      .update(approvals)
      .set({ status: 'rejected', decidedAt: new Date() })
      .where(
        and(
          input.conversationId ? eq(approvals.conversationId, input.conversationId) : isNull(approvals.conversationId),
          eq(approvals.kind, input.kind),
          eq(approvals.status, 'pending'),
        ),
      )
  } else {
    // The same request already waiting (a retried reply asking again): reuse it, so the team isn't asked twice.
    const waiting = await db
      .select()
      .from(approvals)
      .where(
        and(
          input.conversationId ? eq(approvals.conversationId, input.conversationId) : isNull(approvals.conversationId),
          eq(approvals.kind, input.kind),
          eq(approvals.status, 'pending'),
          sql`${approvals.payload} = ${JSON.stringify(input.payload ?? {})}::jsonb`,
        ),
      )
      .limit(1)
    if (waiting[0]) return waiting[0]
  }
  const rule = await citeRule(db, input.rule)
  const [row] = await db
    .insert(approvals)
    .values({
      kind: input.kind,
      conversationId: input.conversationId,
      summary: input.summary,
      text: input.text ?? null,
      photos: input.photos ?? [],
      payload: { ...input.payload, ...(rule ? { rule } : {}) },
      goalId: input.goalId,
      aiTraceId: input.traceId ?? null,
      risk: riskOfKind(input.kind),
      undo: undoOfKind(input.kind),
      expiresAt: askExpiresAt(input.kind),
    })
    .returning()
  await notifyTeam(db, {
    kind: 'approval',
    conversationId: input.conversationId ?? undefined,
    approvalId: row?.id,
    actorType: 'ai',
    body: input.summary,
  })
  return row
}

/**
 * The AI's message to a customer: sent now, or held as a draft when the shop wants to approve that kind of
 * message first ("reply" for answers, "nudge" for follow-ups and goals). Returns what happened.
 */
async function draftsOn(db: Db, conversationId: string) {
  const [row] = await db
    .select({ drafts: inboxes.aiDrafts })
    .from(conversations)
    .innerJoin(inboxes, eq(inboxes.id, conversations.inboxId))
    .where(eq(conversations.id, conversationId))
  return Boolean(row?.drafts)
}

export async function deliverAiMessage(
  db: Db,
  queue: Queue,
  input: {
    kind: 'reply' | 'nudge'
    conversationId: string
    text: string
    photos?: string[]
    cards?: Record<string, ProductCard>
    traceId?: string | null
    goalId?: string
    /** See sendAiMessage. Kept on a held draft so the approved message gets the same id. */
    memoryMessageId?: string
    /** The customer agent that wrote it; kept on a held draft too. */
    agentKey?: string
    /** The artifact it opens; kept on a held draft too. */
    artifactRunId?: string
  },
) {
  // Replies wait as drafts on channels set to "Drafts"; follow-ups follow the shop's permission for them.
  const held =
    input.kind === 'reply' ? await draftsOn(db, input.conversationId) : (await getPermissions(db)).nudges === 'ask'
  if (held) {
    const approval = await requestApproval(db, {
      kind: input.kind,
      conversationId: input.conversationId,
      summary: input.text.slice(0, 160),
      text: input.text,
      photos: input.photos,
      goalId: input.goalId,
      traceId: input.traceId,
      payload: {
        ...(input.memoryMessageId ? { memoryMessageId: input.memoryMessageId } : {}),
        ...(input.agentKey ? { agentKey: input.agentKey } : {}),
        ...(input.artifactRunId ? { artifactRunId: input.artifactRunId } : {}),
        ...(input.cards && Object.keys(input.cards).length ? { cards: input.cards } : {}),
      },
    })
    await logAiActivity(db, {
      conversationId: input.conversationId,
      kind: 'drafted',
      summary: input.text,
    })
    return { held: true as const, approvalId: approval?.id }
  }
  const messageId = await sendAiMessage(db, queue, { ...input, id: input.memoryMessageId })
  await logAiActivity(db, {
    conversationId: input.conversationId,
    kind: input.kind === 'nudge' ? 'nudged' : 'replied',
    summary: input.text,
  })
  return { held: false as const, messageId }
}

/** One ask as every card shows it, with who asked (by name) and the wider yeses its Approve menu may offer. */
export function toApprovalItem(a: typeof approvals.$inferSelect, requestedBy: string | null): ApprovalItem {
  return {
    id: a.id,
    kind: a.kind,
    conversationId: a.conversationId,
    summary: a.summary,
    text: a.text,
    photos: a.photos,
    status: a.status,
    card: a.card,
    risk: a.risk,
    undo: a.undo,
    source: a.source,
    expiresAt: a.expiresAt?.toISOString() ?? null,
    error: a.error,
    requestedBy,
    allow: allowOptionsOf(a),
    rule: (a.payload.rule as ApprovalItem['rule'] | undefined) ?? null,
    hasTrace: Boolean(a.aiTraceId),
    createdAt: a.createdAt.toISOString(),
  }
}

/** Asks matching `where`, newest first, as cards. */
export async function listApprovalItems(db: Db, where: SQL | undefined, limit = 100): Promise<ApprovalItem[]> {
  const rows = await db.select().from(approvals).where(where).orderBy(desc(approvals.createdAt)).limit(limit)
  return withRequesters(db, rows)
}

/** Turns ask rows into cards, naming who asked in one lookup. */
export async function withRequesters(db: Db, rows: (typeof approvals.$inferSelect)[]): Promise<ApprovalItem[]> {
  const ids = [...new Set(rows.flatMap((r) => (r.requestedByUserId ? [r.requestedByUserId] : [])))]
  const names = new Map(
    ids.length
      ? (await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, ids))).map((u) => [
          u.id,
          u.name,
        ])
      : [],
  )
  return rows.map((r) => toApprovalItem(r, (r.requestedByUserId && names.get(r.requestedByUserId)) || null))
}
