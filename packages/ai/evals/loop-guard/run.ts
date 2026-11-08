/**
 * Loop guard eval:
 *   - one reply that runs the same lookup 3 times gets one nudge (not twice), and a 4th time stops the run;
 *   - different lookups, or the same tool with different input, never trip it;
 *   - a chat going in circles (the AI says "let me check" twice while the customer asks again) is caught;
 *   - a chat moving forward, or too short to tell, is not.
 *
 *   pnpm --filter @omni/ai eval:loop-guard
 */
import type { ProcessInputStepArgs } from '@mastra/core/processors'
import { getDb, inShop, sql } from '@omni/db'
import { goingInCircles, LoopGuard } from '../../src/guardrails/loop-guard.ts'
import { recordEval } from '../lib.ts'

let passed = 0
let total = 0
const check = (name: string, ok: boolean, detail = '') => {
  total++
  if (ok) passed++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail.slice(0, 300)}`}`)
}

console.log('# Loop guard eval\n')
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
const same = call('searchProductsTool', { query: 'red kurta' })
const state = {}
const third = await run(steps(same, same, same), state)
check('the same lookup 3 times gets a nudge', third.nudged && !third.aborted, JSON.stringify(third))
const again = await run(steps(same, same, same), state)
check('the nudge comes once', !again.nudged && !again.aborted, JSON.stringify(again))
const fourth = await run(steps(same, same, same, same), state)
check('a 4th time stops the run', /stuck/.test(fourth.aborted), JSON.stringify(fourth))
const varied = await run(
  steps(
    call('searchProductsTool', { query: 'red kurta' }),
    call('searchProductsTool', { query: 'blue kurta' }),
    call('searchProductsTool', { query: 'green kurta' }),
    call('checkOrdersTool', {}),
  ),
)
check('different input or tools never trip it', !varied.nudged && !varied.aborted, JSON.stringify(varied))

const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(
  sql`select shop_id as id from ai_settings where model is not null and api_key_encrypted is not null limit 1`,
)
if (!shops[0]) throw new Error('No shop has a chat model set up')
await inShop(shops[0].id, async () => {
  const circling = await goingInCircles([
    { role: 'user', content: 'Is the red kurta in stock in XL?' },
    { role: 'assistant', content: 'Let me check that for you and get back to you shortly!' },
    { role: 'user', content: 'Any update? Is XL available?' },
    { role: 'assistant', content: 'Thanks for waiting! Let me check and get back to you soon.' },
    { role: 'user', content: 'Hello?? XL or not?' },
  ])
  check('a chat going in circles is caught', circling)
  const moving = await goingInCircles([
    { role: 'user', content: 'Is the red kurta in stock in XL?' },
    { role: 'assistant', content: 'Yes, XL is in stock at NPR 2,400. Want me to place the order?' },
    { role: 'user', content: 'Yes please, deliver to Baneshwor.' },
    { role: 'assistant', content: 'Great! Cash on delivery or eSewa?' },
    { role: 'user', content: 'Cash on delivery.' },
  ])
  check('a chat moving forward is not', !moving)
  const short = await goingInCircles([
    { role: 'user', content: 'Hi' },
    { role: 'assistant', content: 'Hello! How can I help?' },
    { role: 'user', content: 'Price of the red kurta?' },
  ])
  check('a short chat is not checked', !short)
})
recordEval('loop-guard', 'loop guard', passed, total)
console.log(`\n${passed}/${total} passed`)
process.exit(0)
