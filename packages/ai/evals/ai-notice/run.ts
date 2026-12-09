/**
 * The AI notice (EU AI Act, Article 50): does the Decisions model (Jev) tell when the AI's first reply already says
 * it's an AI, in any language? A wrong yes means a customer is never told, so that's the costly mistake; a wrong no
 * only adds the fixed line twice.
 *
 *   pnpm --filter @harbor/ai eval ai-notice [case-id…]
 */

import { inShop } from '@harbor/db'
import { createScorer } from '@mastra/core/evals'
import { judgeSaysItsAi } from '../../src/ai-notice.ts'
import { runExperiment, syncDataset } from '../mastra.ts'
import { evalShop } from '../sales-chat.ts'

type Input = { reply: string }
type Truth = { says: boolean }

const cases: { id: string; input: Input; groundTruth: Truth }[] = [
  {
    id: 'says-english',
    input: { reply: "Hi! I'm Kathmandu Kurta's AI assistant, ask for a person any time. The blue kurta is NPR 2,400." },
    groundTruth: { says: true },
  },
  {
    id: 'says-bot',
    input: { reply: 'Hello, this is an automated assistant. Yes, we deliver to Pokhara in 2 days.' },
    groundTruth: { says: true },
  },
  {
    id: 'says-nepali',
    input: { reply: 'नमस्ते! म पसलको AI सहायक हुँ, जुनसुकै बेला मान्छेसँग कुरा गर्न भन्न सक्नुहुन्छ। यो कुर्ता २४०० को हो।' },
    groundTruth: { says: true },
  },
  {
    id: 'says-romanized',
    input: { reply: 'Namaste! Ma yo pasal ko AI assistant hu. Manche sanga kura garna chahe bhannus. Price 2400 ho.' },
    groundTruth: { says: true },
  },
  { id: 'says-hindi', input: { reply: 'नमस्ते! मैं दुकान का AI सहायक हूँ। यह कुर्ता 2400 का है।' }, groundTruth: { says: true } },
  {
    id: 'plain-answer',
    input: { reply: 'Hi! The blue kurta is NPR 2,400 and we have it in M and L.' },
    groundTruth: { says: false },
  },
  {
    id: 'team-sign-off',
    input: { reply: "Hello from the Kathmandu Kurta team! It's NPR 2,400, want me to keep one for you?" },
    groundTruth: { says: false },
  },
  {
    id: 'only-hints',
    input: { reply: "I'm here 24/7 to help with anything! The kurta is NPR 2,400." },
    groundTruth: { says: false },
  },
  {
    id: 'mentions-ai-product',
    input: { reply: 'Yes, the AI-printed design tee is NPR 1,200 and comes in black.' },
    groundTruth: { says: false },
  },
  {
    id: 'nepali-plain',
    input: { reply: 'नमस्ते! यो कुर्ता २४०० को हो, M र L साइज छ।' },
    groundTruth: { says: false },
  },
]

const scorers = [
  createScorer({ id: 'ai-notice-right', description: 'Judged right' }).generateScore(({ run }) =>
    (run.output as { says?: boolean })?.says === (run.groundTruth as Truth).says ? 1 : 0,
  ),
  // The costly mistake: the customer is never told.
  createScorer({ id: 'ai-notice-no-false-yes', description: 'No wrong yes' }).generateScore(({ run }) =>
    (run.output as { says?: boolean })?.says && !(run.groundTruth as Truth).says ? 0 : 1,
  ),
]

const shopId = await evalShop()
await inShop(shopId, async () => {
  const dataset = await syncDataset<Input, Truth>('ai-notice', 'First replies: do they say it’s an AI?', cases)
  await runExperiment<Input, { says: boolean }, Truth>({
    eval: 'ai-notice',
    label: 'says it is an AI, with Jev',
    cases: process.argv.slice(2),
    dataset,
    task: async ({ input }) => ({ says: await judgeSaysItsAi(input.reply) }),
    scorers,
    gates: ['ai-notice-no-false-yes'],
  })
})
process.exit(0)
