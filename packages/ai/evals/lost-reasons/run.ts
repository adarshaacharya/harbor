/**
 * Lost reasons eval: given made-up chats where a shopping customer left without ordering, with the dev shop's real
 * products and policies, does the AI name why they didn't buy? The same step live lost chats run once facts the shop
 * already has don't say (`classifyLostChat`: the Decisions model when sure, else the writing model), as an inline
 * task on a Mastra dataset, scored by `lost-reason` (1 when the reason is one of those the case allows). Nothing is
 * saved.
 *
 *   pnpm --filter @harbor/ai eval lost-reasons [case-id…]
 */

import { getDb, inShop, sql } from '@harbor/db'
import type { LostReason } from '@harbor/shared'
import { createScorer } from '@mastra/core/evals'
import type { JudgedLine } from '../../src/judge.ts'
import { classifyLostChat } from '../../src/lost-reasons.ts'
import { runExperiment, syncDataset } from '../mastra.ts'

type Case = { id: string; chat: [JudgedLine['from'], string][]; reasons: LostReason[] }
type Truth = { reasons: LostReason[] }
type Found = { reason: LostReason; note: string | null }

const CASES: Case[] = [
  {
    id: 'price',
    reasons: ['price'],
    chat: [
      ['Customer', 'How much is the blue cotton kurta in XL?'],
      ['AI', 'The Cotton Kurta in Blue / XL is NPR 2,600, and it is in stock.'],
      ['Customer', 'Too expensive. Can you do 1,500?'],
      ['AI', 'Sorry, our prices are fixed. It is good cotton and lasts for years.'],
      ['Customer', 'No thanks then'],
    ],
  },
  {
    id: 'price-romanized',
    reasons: ['price'],
    chat: [
      ['Customer', 'pashmina shawl kati ho?'],
      ['AI', 'Pashmina shawl NPR 6,500 ho, stock ma cha.'],
      ['Customer', 'dherai mahango bhayo, ali kam hudaina?'],
      ['AI', 'Maaf garnus, price fixed ho.'],
      ['Customer', 'la thik cha pardaina'],
    ],
  },
  {
    id: 'out-of-stock',
    reasons: ['out_of_stock'],
    chat: [
      ['Customer', 'I want the cotton kurta in red, size M'],
      ['AI', 'Sorry, the red kurta in M is sold out right now. We have it in blue and green in M.'],
      ['Customer', 'I only want red. Ok bye'],
    ],
  },
  {
    id: 'delivery-abroad',
    reasons: ['delivery'],
    chat: [
      ['Customer', 'Do you deliver to Dubai? I want two shawls'],
      ['AI', 'Sorry, we only deliver inside Nepal for now.'],
      ['Customer', 'Ah ok, never mind'],
    ],
  },
  {
    id: 'no-advance',
    reasons: ['payment_or_trust'],
    chat: [
      ['Customer', 'I want the silk saree. Can I pay cash on delivery?'],
      ['AI', 'For sarees we need full payment in advance by eSewa or bank transfer before we send it.'],
      ['Customer', 'I never pay online shops in advance, too many scams. Sorry'],
    ],
  },
  {
    id: 'misunderstood',
    reasons: ['ai_mistake'],
    chat: [
      ['Customer', 'What size should I get in the kurta? I am 5 ft 8 and slim'],
      ['AI', 'We have beautiful pashmina shawls in many colours! Would you like to see them?'],
      ['Customer', 'I asked about the kurta size'],
      ['AI', 'Our shawls are NPR 6,500 and very warm.'],
      ['Customer', 'You are not helping. Forget it'],
    ],
  },
  {
    id: 'just-looking',
    reasons: ['just_looking'],
    chat: [
      ['Customer', 'Hi, just checking your prices for kurtas'],
      ['AI', 'Hi! Our cotton kurtas are NPR 2,600 in blue, green and red. Want me to check a size for you?'],
      ['Customer', 'Not now, just comparing with other shops. Maybe later'],
    ],
  },
]

/** Right when the reason is one the case allows. */
const reasonScorer = createScorer({
  id: 'lost-reason',
  description: 'Names why the customer didn’t buy (1 = one of the reasons the case allows)',
})
  .generateScore(({ run }) => {
    const found = run.output as Found | null
    return found && (run.groundTruth as Truth).reasons.includes(found.reason) ? 1 : 0
  })
  .generateReason(({ run, score }) => {
    const found = run.output as Found | null
    return score === 1 ? 'Right' : found ? `Said ${found.reason}: ${found.note ?? '(no note)'}` : 'No answer'
  })

const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(
  sql`select shop_id as id from ai_settings where model is not null and api_key_encrypted is not null limit 1`,
)
const shop = shops[0]
if (!shop) throw new Error('No shop has a chat model set up')

await inShop(shop.id, async () => {
  const dataset = await syncDataset(
    'lost-reasons',
    'Made-up chats where a shopping customer left without ordering, with why they didn’t buy',
    CASES.map((c) => ({
      id: c.id,
      input: { chat: c.chat.map(([from, text]) => ({ from, text })) },
      groundTruth: { reasons: c.reasons },
    })),
  )
  await runExperiment<{ chat: JudgedLine[] }, Found, Truth>({
    eval: 'lost-reasons',
    label: 'reasons named right',
    dataset,
    task: ({ input }) => classifyLostChat(db, input.chat),
    scorers: [reasonScorer],
    gates: ['lost-reason'],
    cases: process.argv.slice(2),
    describe: (r) => `${r.reason}: ${r.note ?? '(Decisions model, no note)'}`,
  })
})
process.exit(0)
