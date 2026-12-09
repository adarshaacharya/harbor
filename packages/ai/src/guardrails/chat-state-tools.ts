import { type ChatOrderState, chatOrderState, getDb } from '@harbor/db'
import type { ProcessInputStepArgs, Processor } from '@mastra/core/processors'

/**
 * Which order tools a step offers, from what the chat has to act on. Every tool still checks the order itself in
 * code (orderAccess); this keeps the AI from offering what it can't do, and leaves a stranger's "cancel order 1042"
 * nothing to aim at until the chat proves an order (find-order), the way Intercom's and Shopify's agents gate order
 * actions on who the buyer is.
 */
const NEEDS: Record<string, (s: ChatOrderState) => boolean> = {
  'confirm-order': (s) => s.open,
  'cancel-order': (s) => s.open,
  'change-order': (s) => s.open,
  'delivery-confirmed': (s) => s.open,
  'check-return': (s) => s.sent || s.returns,
  'start-return': (s) => s.sent,
  'return-status': (s) => s.sent || s.returns,
  'request-refund': (s) => s.any,
  'mark-delivered': (s) => s.any,
  'invoice-link': (s) => s.any,
  'pay-by': (s) => s.owes,
  'statement-link': (s) => s.owes,
}

/** Tools after which the chat may have a new order to act on, so the next step looks again. */
const CHANGES_STATE = new Set([
  'find-order',
  'place-order',
  'confirm-order',
  'cancel-order',
  'change-order',
  'start-return',
  'mark-delivered',
])

/** A step's tool call: the AI SDK's shape (toolName on it), or Mastra's chunk shape (under payload). */
type Call = { toolName?: string; payload?: { toolName?: string } }

export class ChatStateTools implements Processor<'chat-state-tools'> {
  readonly id = 'chat-state-tools'
  readonly name = 'Chat state tools'

  async processInputStep({ tools, steps, state, requestContext }: ProcessInputStepArgs) {
    const conversationId = requestContext?.get('conversationId')
    const contactId = requestContext?.get('contactId')
    // A practice chat with a made-up customer has no orders to look at: it keeps every tool.
    if (!tools || typeof conversationId !== 'string' || typeof contactId !== 'string') return
    const last = steps.at(-1)
    const changed = ((last?.toolCalls ?? []) as Call[]).some((c) =>
      CHANGES_STATE.has(c.toolName ?? c.payload?.toolName ?? ''),
    )
    if (!state.chat || changed) state.chat = await chatOrderState(getDb(), { conversationId, contactId })
    const chat = state.chat as ChatOrderState
    const kept = Object.entries(tools).filter(([name, tool]) => {
      const id = (tool as { id?: string }).id ?? name
      const needs = NEEDS[id] ?? NEEDS[name]
      return !needs || needs(chat)
    })
    if (kept.length === Object.keys(tools).length) return
    return { tools: Object.fromEntries(kept) }
  }
}
