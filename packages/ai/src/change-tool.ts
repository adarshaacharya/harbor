import { allowedByRule, asActor, getDb } from '@harbor/db'
import { log } from '@harbor/log'
import type { ApprovalCard } from '@harbor/shared'
import { createTool, type ToolStream } from '@mastra/core/tools'
import type { z } from 'zod'
import { hasReadOutsideWords } from './guardrails/untrusted-input.ts'
import { recordOwnerAsk, settleOwnerAsk } from './owner-asks.ts'

/** What a change would do, as the owner's card; or why it can't be done, which only the agent hears. */
export type ChangeCheck = { card: ApprovalCard } | { error: string }

type Ctx = {
  requestContext?: { get(key: string): unknown }
  writer?: ToolStream
  agent?: { toolCallId: string; threadId?: string }
  /** Set by a plan, so all its steps' changes are one batch to undo. */
  changeBatch?: string
}

/**
 * A tool that changes the shop, on Mastra's tool approval. `check` runs first: a change that can't happen goes back
 * to the agent as an error without asking anyone; one that can pauses the run on its card for the owner's Approve
 * or Decline (Ask shows the card, Telegram sends it with buttons). `execute` runs only after Approve, and checks
 * again what may have changed while the card waited.
 */
export function changeTool<S extends z.ZodObject, O>(spec: {
  id: string
  description: string
  inputSchema: S
  check: (input: z.infer<S>) => Promise<ChangeCheck>
  execute: (input: z.infer<S>, context: Ctx) => Promise<O>
}) {
  type In = z.infer<S>
  const tool = createTool({
    id: spec.id,
    description: `${spec.description} The owner approves or declines it on a card; a decline says what to change.`,
    inputSchema: spec.inputSchema,
    // Asks every time, unless the owner gave a wider yes for this kind of change in this chat or for this agent.
    // Anything high risk (money) or blocked always asks.
    requireApproval: async (input, ctx) => {
      const rc = ctx?.requestContext
      const text = (key: string) => (typeof rc?.[key] === 'string' ? (rc[key] as string) : undefined)
      const userId = text('userId')
      const chat = text('askChat')
      const agentKey = text('agentKey') ?? 'assistant'
      const places = [
        ...(userId && chat ? [{ scope: 'chat' as const, scopeId: `${userId}:${chat}` }] : []),
        { scope: 'agent' as const, scopeId: agentKey },
      ]
      // After reading a customer's or an outside service's words, nothing goes ahead on a wider yes.
      if (hasReadOutsideWords(rc)) return true
      try {
        if (!(await allowedByRule(getDb(), spec.id, places))) return true
        const checked = await spec.check(input as In)
        return !('card' in checked) || checked.card.risk === 'high' || Boolean(checked.card.blocked)
      } catch {
        return true
      }
    },
    beforeApproval: async (input, context) => {
      const checked = await spec.check(input as In)
      if ('error' in checked) return { proceed: false, output: { ok: false, error: checked.error } }
      // A card nobody may approve (a zero price) goes back to the agent instead of waiting for a No.
      if (checked.card.blocked) return { proceed: false, output: { ok: false, error: checked.card.blocked } }
      await recordOwnerAsk({
        toolCallId: context.toolCallId,
        toolName: spec.id,
        card: checked.card,
        requestContext: context.requestContext,
        plan: Boolean(checked.card.steps?.length),
      }).catch((err) => log.warn('[asks] could not record an owner card', err))
    },
    // The card in place of the raw input (ids, numbers), so the owner reads what will happen.
    transform: {
      display: {
        input: async ({ input }) => {
          if (!input) return input
          const checked = await spec.check(input as In)
          return 'card' in checked ? checked.card : { title: checked.error }
        },
      },
    },
    // Saved versions say the AI made it, where (the chat thread or routine), and why: the card the owner approved.
    execute: async (input, context) => {
      const checked = await spec.check(input as In).catch(() => undefined)
      const get = (key: string) => {
        const value = context.requestContext?.get(key)
        return typeof value === 'string' ? value : undefined
      }
      const result = await asActor(
        {
          kind: 'ai',
          agentKey: get('agentKey'),
          threadId: context.agent?.threadId,
          routineId: get('routineId'),
          conversationId: get('conversationId'),
          reason: checked && 'card' in checked ? checked.card.title : undefined,
        },
        () => spec.execute(input as In, context),
      )
      // The card's ask: done, or failed with why (a tool says ok: false rather than throwing).
      const toolCallId = context.agent?.toolCallId
      if (toolCallId) {
        const failed = (result as { ok?: boolean; error?: string } | null)?.ok === false
        await settleOwnerAsk(toolCallId, {
          status: failed ? 'failed' : 'approved',
          error: failed ? (result as { error?: string }).error : undefined,
        }).catch((err) => log.warn('[asks] could not record an owner card outcome', err))
      }
      return result
    },
  })
  // `run` makes the change without asking again: only for a plan the owner approved as a whole (plan-changes).
  return Object.assign(tool, { check: spec.check, run: spec.execute, schema: spec.inputSchema })
}

export type ChangeTool = {
  check: (input: never) => Promise<ChangeCheck>
  run: (input: never, context: Ctx) => Promise<unknown>
  schema: z.ZodObject
}

export const isChangeTool = (tool: unknown): tool is ChangeTool =>
  typeof (tool as Partial<ChangeTool> | null)?.check === 'function'
