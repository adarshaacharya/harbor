/**
 * The loop guard, in code: one reply that runs the same lookup 3 times gets one nudge, a 4th time stops the run, and
 * different lookups never trip it. A chat too short to tell isn't checked. (Whether the AI judges a chat as going in
 * circles is the loop-guard eval.)
 */
import type { ProcessInputStepArgs } from '@mastra/core/processors'
import { describe, expect, it } from 'vitest'
import { goingInCircles, LoopGuard } from '../src/guardrails/loop-guard.ts'

const call = (toolName: string, args: unknown) => ({ payload: { toolName, args } })
const steps = (...calls: ReturnType<typeof call>[]) => calls.map((c) => ({ toolCalls: [c] }))

async function run(stepList: unknown[], state: Record<string, unknown> = {}) {
  let aborted = ''
  const result = await new LoopGuard().processInputStep({
    steps: stepList,
    systemMessages: [],
    state,
    abort: ((reason: string) => {
      aborted = reason
    }) as never,
  } as unknown as ProcessInputStepArgs)
  return { aborted, nudged: (result.systemMessages?.length ?? 0) > 0 }
}

describe('the same lookup over and over', () => {
  const same = call('searchProductsTool', { query: 'red kurta' })

  it('nudges once at the third time, and stops the run at the fourth', async () => {
    const state = {}
    expect(await run(steps(same, same, same), state)).toEqual({ aborted: '', nudged: true })
    expect(await run(steps(same, same, same), state)).toEqual({ aborted: '', nudged: false })
    expect((await run(steps(same, same, same, same), state)).aborted).toMatch(/stuck/)
  })

  it('never trips on different input or tools', async () => {
    const varied = await run(
      steps(
        call('searchProductsTool', { query: 'red kurta' }),
        call('searchProductsTool', { query: 'blue kurta' }),
        call('searchProductsTool', { query: 'green kurta' }),
        call('checkOrdersTool', {}),
      ),
    )
    expect(varied).toEqual({ aborted: '', nudged: false })
  })
})

it('doesn’t check a chat too short to tell', async () => {
  const short = await goingInCircles([
    { role: 'user', content: 'Hi' },
    { role: 'assistant', content: 'Hello! How can I help?' },
    { role: 'user', content: 'Price of the red kurta?' },
  ])
  expect(short).toBe(false)
})
