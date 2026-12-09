import { createHash } from 'node:crypto'
import { and, approvals, eq, getDb, inArray } from '@harbor/db'
import { type ApprovalCard, askExpiresAt } from '@harbor/shared'

/** A run's request context: Mastra's RequestContext, or the plain object `beforeApproval` gets. */
type Ctx = { get(key: string): unknown } | Record<string, unknown> | undefined

const text = (ctx: Ctx, key: string) => {
  const value =
    typeof ctx?.get === 'function'
      ? (ctx as { get(key: string): unknown }).get(key)
      : (ctx as Record<string, unknown> | undefined)?.[key]
  return typeof value === 'string' && value ? value : undefined
}

/** What a card says will change, as a short hash: approving checks a fresh card still says the same. */
export const fingerprintOf = (card: ApprovalCard) =>
  createHash('sha256')
    .update(
      JSON.stringify({ title: card.title, rows: card.rows ?? [], steps: card.steps ?? [], blocked: card.blocked }),
    )
    .digest('hex')
    .slice(0, 16)

/**
 * Writes the ask for an owner card the moment its run pauses for approval (Mastra's `beforeApproval`), so the card
 * is on Today, the bell and Telegram for anyone allowed to decide it, and survives a restart. Mastra keeps the paused
 * run; the row points at it by tool call. Runs outside a teammate's assistant chat (tests, MCP checks) write nothing.
 */
export async function recordOwnerAsk(input: {
  toolCallId: string
  toolName: string
  card: ApprovalCard
  requestContext: Ctx
  /** A plan (submit_plan or plan-changes): its steps are the card. */
  plan?: boolean
  /** A question with choices (ask_question) rather than a change to approve. */
  question?: boolean
}) {
  const userId = text(input.requestContext, 'userId')
  const chat = text(input.requestContext, 'askChat')
  if (!userId || !chat) return
  const db = getDb()
  const [existing] = await db
    .select({ id: approvals.id })
    .from(approvals)
    .where(eq(approvals.toolCallId, input.toolCallId))
    .limit(1)
  if (existing) return
  await db.insert(approvals).values({
    kind: input.question ? 'question' : 'change',
    source: 'assistant',
    conversationId: text(input.requestContext, 'conversationId') ?? null,
    summary: input.card.title.slice(0, 300),
    card: input.card,
    risk: input.card.risk ?? 'low',
    undo: input.card.undo ?? (input.question ? 'no' : input.plan ? 'partly' : 'yes'),
    fingerprint: fingerprintOf(input.card),
    toolCallId: input.toolCallId,
    requestedByUserId: userId,
    payload: {
      toolName: input.toolName,
      agentKey: text(input.requestContext, 'agentKey') ?? 'assistant',
      chat,
      plan: Boolean(input.plan),
    },
    expiresAt: askExpiresAt('change'),
  })
}

/** The ask a paused tool call waits on, if one was written. */
export async function ownerAskOf(toolCallId: string) {
  const [row] = await getDb().select().from(approvals).where(eq(approvals.toolCallId, toolCallId)).limit(1)
  return row
}

/** Records the decision on an owner card made wherever the run was answered (the chat, Telegram, Today). */
export async function settleOwnerAsk(
  toolCallId: string,
  outcome: { status: 'approved' | 'rejected' | 'failed' | 'applying'; userId?: string; error?: string },
) {
  await getDb()
    .update(approvals)
    .set({
      status: outcome.status,
      error: outcome.error ?? null,
      ...(outcome.status === 'applying' || outcome.status === 'rejected'
        ? { decidedByUserId: outcome.userId ?? null, decidedAt: new Date() }
        : {}),
    })
    .where(and(eq(approvals.toolCallId, toolCallId), inArray(approvals.status, ['pending', 'applying'])))
}

/**
 * Mastra's `beforeApproval` for a tool that asks the owner first (an owner's custom action, a connector on "Ask
 * me"): its card becomes an ask on Today, the bell and Telegram, like the shop's own changes. Never blocks the run.
 */
export function askOwnerFirst(toolName: string, cardOf: (input: Record<string, unknown>) => ApprovalCard) {
  return async (input: unknown, context: { toolCallId: string; requestContext?: Ctx }) => {
    await recordOwnerAsk({
      toolCallId: context.toolCallId,
      toolName,
      card: cardOf((input ?? {}) as Record<string, unknown>),
      requestContext: context.requestContext,
    }).catch(() => undefined)
  }
}

/** After an asked-first tool ran: its ask is approved, or failed with the tool's own error. */
export async function settleAfterRun(toolCallId: string | undefined, result: unknown) {
  if (!toolCallId) return
  const failed = (result as { ok?: boolean } | null)?.ok === false
  await settleOwnerAsk(toolCallId, {
    status: failed ? 'failed' : 'approved',
    error: failed ? (result as { error?: string }).error : undefined,
  }).catch(() => undefined)
}

/** The card for a tool's input: each argument as a row, in plain words. */
export const inputRows = (input: Record<string, unknown>) =>
  Object.entries(input).map(([k, v]) => ({
    name: k.replaceAll('_', ' '),
    to: typeof v === 'string' ? v : JSON.stringify(v),
  }))
