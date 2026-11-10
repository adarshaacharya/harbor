/** One reply per turn: the assistant doesn't answer its own notes. */
import { describe, expect, it } from 'vitest'

// Through the package entry first: the agents import each other.
await import('../src/index.ts')
const { answered } = await import('../src/agents/shop-assistant.ts')
const { CurrentTime } = await import('../src/current-time.ts')

describe('the time note', () => {
  const sent = async (stepNumber: number) => {
    const signals: unknown[] = []
    await new CurrentTime(async () => 'Asia/Kathmandu').processInputStep({
      stepNumber,
      sendSignal: async (signal: unknown) => void signals.push(signal),
    } as never)
    return signals
  }

  it('goes before the first model call', async () => {
    expect(await sent(0)).toHaveLength(1)
  })

  it('isn’t repeated after a tool call, where the model took it for the owner speaking', async () => {
    expect(await sent(1)).toHaveLength(0)
  })
})

describe('stopping once the reply is written', () => {
  const step = (text: string, ...tools: string[]) => ({ text, toolCalls: tools.map((toolName) => ({ toolName })) })

  it('stops when the only tool call after the reply was a memory note', () => {
    expect(answered({ steps: [step('Done — 16 products flagged.', 'updateWorkingMemory')] })).toBe(true)
  })

  it('carries on after real work, or a memory note with no reply yet', () => {
    expect(answered({ steps: [step('Checking stock…', 'queryShopData')] })).toBe(false)
    expect(answered({ steps: [step('Saving that.', 'updateWorkingMemory', 'queryShopData')] })).toBe(false)
    expect(answered({ steps: [step('', 'updateWorkingMemory')] })).toBe(false)
    expect(answered({ steps: [step('All done.')] })).toBe(false)
  })
})
