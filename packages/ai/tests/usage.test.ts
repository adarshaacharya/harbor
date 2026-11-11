/** What each AI call's cost is recorded as, for the costs page and the shop's limits. */
import { describe, expect, it } from 'vitest'

await import('../src/index.ts')
const { attribute } = await import('../src/usage.ts')

const run = { shopId: 's', agent: 'shop-assistant', context: { userId: 'u1', agentKey: 'assistant' }, at: 0 }
const call = (entityId: string) => ({
  usageId: 'x',
  traceId: 't',
  at: new Date(),
  entityId,
  input: 1,
  cached: 0,
  output: 1,
  cost: 0,
})

describe('a background job’s calls', () => {
  it('are their own category, still the teammate’s', () => {
    expect(attribute(run, call('shop-job'))).toMatchObject({
      source: 'job',
      userId: 'u1',
      agent: 'background-job',
    })
  })

  it('leave the assistant’s own calls as they were', () => {
    expect(attribute(run, call('shop-assistant'))).toMatchObject({ source: 'assistant', agent: 'shop-assistant' })
  })

  it('count toward the owner-made agent the chat was with', () => {
    const own = { ...run, context: { userId: 'u1', agentKey: 'stock-keeper' } }
    expect(attribute(own, call('shop-job'))).toMatchObject({ agent: 'agent.stock-keeper' })
  })
})

describe('a task handed to a specialist', () => {
  it('counts as that agent’s, in the teammate’s assistant chat', () => {
    expect(attribute(run, call('specialist-marketing'))).toMatchObject({
      source: 'assistant',
      userId: 'u1',
      agent: 'agent.marketing',
    })
  })
})
