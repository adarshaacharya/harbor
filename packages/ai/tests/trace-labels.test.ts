/** Each trace is labelled for Studio's filters: the kind of run, test runs, and the shop it ran in. */
import type { AnySpan } from '@mastra/core/observability'
import { expect, it } from 'vitest'
import { TraceLabels } from '../src/trace-labels.ts'
import { devShopId, inDevShop } from './shop.ts'

const span = (fields: Partial<AnySpan>) => ({ isRootSpan: true, ...fields }) as AnySpan

it('tags a live reply by its agent and adds the shop', () =>
  inDevShop(async () => {
    const out = new TraceLabels().process(span({ entityId: 'sales-agent' }))
    expect(out?.tags).toEqual(['live'])
    expect(out?.metadata?.shopId).toBe(await devShopId())
  }))

it('marks test runs and experiments', () => {
  const out = new TraceLabels().process(
    span({ entityId: 'shop-assistant', metadata: { test: true, experimentId: 'e1' } }),
  )
  expect(out?.tags).toEqual(['owner', 'test', 'eval'])
})

it('calls anything else a helper, and leaves child spans alone', () => {
  expect(new TraceLabels().process(span({ entityId: 'photo-reader' }))?.tags).toEqual(['helper'])
  const child = { isRootSpan: false, entityId: 'sales-agent' } as AnySpan
  expect(new TraceLabels().process(child)?.tags).toBeUndefined()
})

it('trims a large processor step to a note of its size, and leaves the rest', async () => {
  const { TraceSize } = await import('../src/trace-size.ts')
  const big = { messages: 'x'.repeat(10_000) }
  const step = new TraceSize().process({
    type: 'processor_run',
    input: big,
    output: { ok: true },
  } as unknown as AnySpan)
  expect(step?.input).toEqual({ trimmed: expect.stringContaining('characters') })
  expect(step?.output).toEqual({ ok: true })
  const tool = new TraceSize().process({ type: 'tool_call', input: big } as unknown as AnySpan)
  expect(tool?.input).toBe(big)
})
