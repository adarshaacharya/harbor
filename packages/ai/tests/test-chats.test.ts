/**
 * Saved lookups in a replayed test chat: a lookup with a saved result gets it instead of running (same arguments
 * first, then the next one for that tool, each once); one without runs as usual. (What the AI replies in a replay is
 * the test-chats eval.)
 */
import { RequestContext } from '@mastra/core/request-context'
import { expect, it } from 'vitest'
import { mockedTool } from '../src/replay.ts'

function lookups() {
  const rc = new RequestContext<Record<string, unknown>>()
  rc.set('toolMocks', [
    { toolName: 'checkOrdersTool', args: {}, output: { orders: ['first'] } },
    { toolName: 'searchProductsTool', args: { query: 'kurta' }, output: { results: ['kurta'] } },
    { toolName: 'searchProductsTool', args: { query: 'shawl' }, output: { results: ['shawl'] } },
  ])
  return (toolName: string, input: unknown) =>
    (mockedTool({ toolName, input, context: { requestContext: rc } } as never) as { output?: unknown } | undefined)
      ?.output
}

it('serves saved lookups: same arguments first, then the next for that tool, each once', () => {
  const call = lookups()
  expect(call('searchProductsTool', { query: 'shawl' })).toEqual({ results: ['shawl'] })
  expect(call('searchProductsTool', { query: 'scarf' })).toEqual({ results: ['kurta'] })
  expect(call('searchProductsTool', { query: 'more' })).toBeUndefined()
})

it('lets a tool with no saved lookup run as usual', () => {
  expect(lookups()('placeOrderTool', {})).toBeUndefined()
})
