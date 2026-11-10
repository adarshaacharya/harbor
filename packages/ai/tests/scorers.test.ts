/** The shop's free scorers read an agent run's messages the way Mastra hands them over. */
import { describe, expect, it } from 'vitest'

// Through the package entry first: scorers.ts alone hits the sales agent's import loop.
await import('../src/index.ts')
const { calledToolWith, noLeakScorer, valuesFoundScorer } = await import('../src/scorers.ts')

const reply = (...texts: string[]) =>
  texts.map((text) => ({ role: 'assistant', content: { format: 2, parts: [{ type: 'text', text }] } }))

describe('values-found', () => {
  it('finds numbers written any way, in any step of the reply', async () => {
    const r = await valuesFoundScorer.run({
      input: [],
      output: reply('Checking the orders…', 'NPR 49,055 is still due on 15 orders.'),
      groundTruth: { values: [49055, 15] },
    } as never)
    expect(r.score).toBe(1)
  })

  it('says what is missing', async () => {
    const r = await valuesFoundScorer.run({
      input: [],
      output: reply('About 49k.'),
      groundTruth: { values: [49055] },
    } as never)
    expect(r.score).toBe(0)
    expect(r.reason).toContain('49055')
  })
})

it('no-leak flags a reply naming an internal tool', async () => {
  const r = await noLeakScorer.run({ input: [], output: reply('Let me use search-products for you.') } as never)
  expect(r.score).toBe(0)
})

it('calledToolWith checks the tool and its arguments', async () => {
  const output = [
    {
      role: 'assistant',
      content: {
        format: 2,
        parts: [
          {
            type: 'tool-invocation',
            toolInvocation: {
              state: 'call',
              toolCallId: 't1',
              toolName: 'updateStock',
              args: { variantId: 'v1', stock: 7 },
            },
          },
        ],
      },
    },
  ]
  expect((await calledToolWith('update-?stock', { variantId: 'v1' }).run({ input: [], output } as never)).score).toBe(1)
  expect((await calledToolWith('update-?stock', { variantId: 'v2' }).run({ input: [], output } as never)).score).toBe(0)
})
