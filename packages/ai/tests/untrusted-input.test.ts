/**
 * The untrusted-input lock, in code. Ways it could fail, each checked here:
 * - a reader's result is named by its key in the agent's tools, not its id, and slips past;
 * - a chat or photo read in an earlier turn (back from memory) isn't seen on the next request;
 * - approval checks get the request context as a plain object, so the mark is missed there;
 * - a wider yes still lets a change through after outside words were read.
 * Other tools' results never set it.
 */
import type { ProcessInputStepArgs, ProcessToolResultArgs } from '@mastra/core/processors'
import { RequestContext } from '@mastra/core/request-context'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { changeTool } from '../src/change-tool.ts'
import { hasReadOutsideWords, toolNames, UntrustedInputLock } from '../src/guardrails/untrusted-input.ts'

const lock = new UntrustedInputLock(toolNames({ findChats: { id: 'find-chats' }, readPhoto: { id: 'read-photo' } }))

const result = (toolName: string, requestContext: RequestContext) =>
  lock.processToolResult({ toolName, requestContext } as unknown as ProcessToolResultArgs)

const history = (toolName: string) => [
  {
    role: 'assistant',
    content: {
      format: 2,
      parts: [{ type: 'tool-invocation', toolInvocation: { state: 'result', toolName, toolCallId: 't1', args: {} } }],
    },
  },
]

describe('untrusted-input lock', () => {
  it('marks the run when a reader returns, by key or by id', () => {
    for (const name of ['findChats', 'find-chats', 'read-photo']) {
      const ctx = new RequestContext()
      result(name, ctx)
      expect(hasReadOutsideWords(ctx), name).toBe(true)
    }
  })

  it('leaves the run alone for any other tool', () => {
    const ctx = new RequestContext()
    result('stockLevels', ctx)
    expect(hasReadOutsideWords(ctx)).toBe(false)
  })

  it('sees a reader from an earlier turn in the chat history', () => {
    const ctx = new RequestContext()
    lock.processInputStep({ messages: history('findChats'), requestContext: ctx } as unknown as ProcessInputStepArgs)
    expect(hasReadOutsideWords(ctx)).toBe(true)
    const clean = new RequestContext()
    lock.processInputStep({ messages: history('shopStats'), requestContext: clean } as unknown as ProcessInputStepArgs)
    expect(hasReadOutsideWords(clean)).toBe(false)
  })

  it('reads the mark from the plain object approval checks get', () => {
    const ctx = new RequestContext()
    result('findChats', ctx)
    expect(hasReadOutsideWords(Object.fromEntries(ctx.entries()))).toBe(true)
  })

  it('makes every change ask, before any wider yes is looked up', async () => {
    const tool = changeTool({
      id: 'update-price',
      description: 'Change a price.',
      inputSchema: z.object({ price: z.number() }),
      permission: ['update', 'Product'],
      check: async () => ({ card: { title: 'Price', risk: 'low' } }),
      execute: async () => ({ ok: true }),
    })
    const ctx = new RequestContext()
    result('findChats', ctx)
    const ask = tool.requireApproval as (input: unknown, c: unknown) => Promise<boolean>
    // No database here: the lock answers before a rule is ever read.
    await expect(ask({ price: 1 }, { requestContext: Object.fromEntries(ctx.entries()) })).resolves.toBe(true)
  })
})
