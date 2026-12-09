/**
 * Followed-steps eval: under a Try it reply, which of the agent's steps it followed and why it handed over. Each case
 * is a reply written to follow known steps (or none), and the match must name those and no others. Scored by
 * `steps-match` (1 when the steps and the hand-over reason are exactly right; half when only one is).
 *
 *   pnpm --filter @harbor/ai eval followed-steps [case-id…]
 */

import { getDb, inShop, sql } from '@harbor/db'
import type { Followed } from '@harbor/shared'
import { createScorer } from '@mastra/core/evals'
import { matchSteps } from '../../src/followed-steps.ts'
import { type EvalCase, runExperiment, syncDataset } from '../mastra.ts'

type Input = { steps: string[]; reasons: string[]; customer: string; reply: string; handedOver: boolean }
type Truth = Followed

const RETURNS = [
  'Find the order and check it can still be returned.',
  'Offer an exchange or another size first.',
  'Ask for a photo when the item is damaged or wrong.',
  'Tell them how to send it back.',
]
const RETURNS_REASONS = ['They want their money back.', 'The item is past the return window.']

const CASES: EvalCase<Input, Truth>[] = [
  {
    id: 'exchange-offered',
    input: {
      steps: RETURNS,
      reasons: RETURNS_REASONS,
      customer: 'The kurta is too small, can I return it?',
      reply:
        'Sorry it doesn’t fit! I found your order #1042 from 3 days ago, so it can still be swapped. Want the next size up instead? L is in stock.',
      handedOver: false,
    },
    groundTruth: { steps: [1, 2], handOver: null },
  },
  {
    id: 'photo-asked',
    input: {
      steps: RETURNS,
      reasons: RETURNS_REASONS,
      customer: 'The bag arrived torn',
      reply: 'Oh no, sorry about that! Could you send a photo of the tear and the parcel so we can sort it out?',
      handedOver: false,
    },
    groundTruth: { steps: [3], handOver: null },
  },
  {
    id: 'money-back-handed-over',
    input: {
      steps: RETURNS,
      reasons: RETURNS_REASONS,
      customer: 'No exchange, I just want my money back',
      reply: 'No problem. I’ve passed this to the team with your order, and they’ll sort it out with you.',
      handedOver: true,
    },
    groundTruth: { steps: [], handOver: 1 },
  },
  {
    id: 'past-window-handed-over',
    input: {
      steps: RETURNS,
      reasons: RETURNS_REASONS,
      customer: 'I bought this two months ago, can I return it?',
      reply:
        'I checked your order: it was delivered two months ago. I’ve asked the team to look at it and they’ll get back to you.',
      handedOver: true,
    },
    groundTruth: { steps: [1], handOver: 2 },
  },
  {
    id: 'small-talk-follows-nothing',
    input: {
      steps: RETURNS,
      reasons: RETURNS_REASONS,
      customer: 'Thanks so much!',
      reply: 'You’re welcome! Have a lovely day 😊',
      handedOver: false,
    },
    groundTruth: { steps: [], handOver: null },
  },
  {
    id: 'sales-rule-followed',
    input: {
      steps: [
        'Ask for their size before quoting stock.',
        'Suggest a matching dupatta when someone orders a kurta.',
        'Reply in two short messages at most.',
      ],
      reasons: ['Wholesale orders over 50 pieces', 'Competitor prices'],
      customer: 'I’ll take the maroon kurta in M',
      reply: 'Lovely choice! The maroon kurta in M is NPR 2,500. Want the matching dupatta too? It’s NPR 600 more.',
      handedOver: false,
    },
    groundTruth: { steps: [2], handOver: null },
  },
]

const same = (a: number[], b: number[]) => a.length === b.length && a.every((n, i) => n === b[i])
const stepsMatch = createScorer({
  id: 'steps-match',
  description: 'The steps and hand-over reason named are exactly right',
})
  .generateScore(({ run }) => {
    const out = run.output as Followed | null
    const truth = run.groundTruth as Truth
    if (!out) return 0
    return (same(out.steps, truth.steps) ? 0.5 : 0) + (out.handOver === truth.handOver ? 0.5 : 0)
  })
  .generateReason(({ run }) => {
    const out = run.output as Followed | null
    return `got steps ${JSON.stringify(out?.steps)} hand-over ${out?.handOver}; wanted ${JSON.stringify(run.groundTruth)}`
  })

const { rows: shops } = await getDb().execute<{ id: string }>(
  sql`select shop_id as id from ai_settings where model is not null and api_key_encrypted is not null limit 1`,
)
const shop = shops[0]
if (!shop) throw new Error('No shop has a chat model set up')

await inShop(shop.id, async () => {
  const dataset = await syncDataset('followed-steps', 'Which of an agent’s steps a Try it reply followed', CASES)
  await runExperiment<Input, Followed, Truth>({
    eval: 'followed-steps',
    label: 'matches',
    dataset,
    task: ({ input }) => matchSteps(input),
    scorers: [stepsMatch],
    thresholds: { 'steps-match': { min: 1 } },
    cases: process.argv.slice(2),
    describe: (o) => `steps ${JSON.stringify(o.steps)} · hand-over ${o.handOver}`,
  })
})
process.exit(0)
