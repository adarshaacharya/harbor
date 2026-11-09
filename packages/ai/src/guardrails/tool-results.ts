import type { Processor, ProcessToolResultArgs } from '@mastra/core/processors'

/** Invisible characters that can smuggle instructions to the model (Unicode tags, zero-width, bidi overrides). */
export const HIDDEN = /[\u{E0000}-\u{E007F}​-‏‪-‮⁠-⁤﻿]/gu

/** The same value with hidden characters taken out of every string in it; the same object when there were none. */
function strip(value: unknown): unknown {
  if (typeof value === 'string') {
    const out = value.replace(HIDDEN, '')
    return out.length === value.length ? value : out
  }
  if (Array.isArray(value)) {
    const items = value.map(strip)
    return items.some((v, i) => v !== value[i]) ? items : value
  }
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    const entries = Object.entries(value).map(([k, v]) => [k, strip(v)] as const)
    return entries.some(([k, v]) => v !== (value as Record<string, unknown>)[k]) ? Object.fromEntries(entries) : value
  }
  return value
}

/**
 * Every tool result is untrusted model input: it can carry a customer's words (a chat, an order note) or an outside
 * service's (a connector). Before the model reads one, hidden characters are taken out, so text a person can't see
 * can't give the model instructions. Mastra's `processToolResult` runs on every tool's result, so no tool can miss it.
 */
export class ToolResultCleaner implements Processor<'tool-result-cleaner'> {
  readonly id = 'tool-result-cleaner'
  readonly name = 'Tool result cleaner'

  async processToolResult({ toolName, toolCallId, args, result, messageList }: ProcessToolResultArgs) {
    const cleaned = strip(result)
    if (cleaned === result) return
    messageList.updateToolInvocation({
      type: 'tool-invocation',
      toolInvocation: { state: 'result', toolCallId, toolName, args, result: cleaned },
    })
  }
}
