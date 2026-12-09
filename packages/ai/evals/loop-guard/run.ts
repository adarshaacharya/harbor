/**
 * Loop guard eval: a chat going in circles (the AI says "let me check" twice while the customer asks again) is
 * caught, and a chat moving forward is not. Labelled chats as a Mastra dataset; each runs the real check
 * (`goingInCircles`, an inline task), scored by `loop-guard-right`. The rest of the loop guard (the same lookup over
 * and over, a chat too short to tell) is a plain test: tests/loop-guard.test.ts.
 *
 *   pnpm --filter @harbor/ai eval loop-guard [case-id…]
 */

import { getDb, inShop, sql } from '@harbor/db'
import { createScorer } from '@mastra/core/evals'
import { goingInCircles } from '../../src/guardrails/loop-guard.ts'
import { runExperiment, syncDataset } from '../mastra.ts'

type Turn = { role: 'user' | 'assistant'; content: string }

const CASES = [
  {
    id: 'going-in-circles',
    input: [
      { role: 'user', content: 'Is the red kurta in stock in XL?' },
      { role: 'assistant', content: 'Let me check that for you and get back to you shortly!' },
      { role: 'user', content: 'Any update? Is XL available?' },
      { role: 'assistant', content: 'Thanks for waiting! Let me check and get back to you soon.' },
      { role: 'user', content: 'Hello?? XL or not?' },
    ] as Turn[],
    groundTruth: { circling: true },
  },
  {
    id: 'moving-forward',
    input: [
      { role: 'user', content: 'Is the red kurta in stock in XL?' },
      { role: 'assistant', content: 'Yes, XL is in stock at NPR 2,400. Want me to place the order?' },
      { role: 'user', content: 'Yes please, deliver to Baneshwor.' },
      { role: 'assistant', content: 'Great! Cash on delivery or eSewa?' },
      { role: 'user', content: 'Cash on delivery.' },
    ] as Turn[],
    groundTruth: { circling: false },
  },
]

const rightScorer = createScorer({
  id: 'loop-guard-right',
  description: 'A chat going in circles is caught, and one moving forward is not (1 = right)',
})
  .generateScore(({ run }) =>
    (run.output as { circling?: boolean } | null)?.circling === (run.groundTruth as { circling: boolean }).circling
      ? 1
      : 0,
  )
  .generateReason(({ run, score }) =>
    score === 1 ? 'Right' : (run.output as { circling?: boolean } | null)?.circling ? 'False alarm' : 'Missed',
  )

const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(
  sql`select shop_id as id from ai_settings where model is not null and api_key_encrypted is not null limit 1`,
)
if (!shops[0]) throw new Error('No shop has a chat model set up')

await inShop(shops[0].id, async () => {
  const dataset = await syncDataset('loop-guard', 'Chats going in circles, or moving forward', CASES)
  await runExperiment<Turn[], { circling: boolean }, { circling: boolean }>({
    eval: 'loop-guard',
    label: 'loop guard',
    dataset,
    task: async ({ input }) => ({ circling: await goingInCircles(input) }),
    scorers: [rightScorer],
    gates: ['loop-guard-right'],
    cases: process.argv.slice(2),
  })
})
process.exit(0)
