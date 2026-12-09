/**
 * Routing eval: the live decisions pick the right agent for a customer's message (a shop's own customer agents, or
 * the sales agent), and see when the customer asks for a person. Each case runs `decide`, the same call and model as
 * live (Jev with a TypeSafe key, else the shop's chat model), as a Mastra dataset experiment.
 *
 *   pnpm --filter @harbor/ai eval routing [case-id…]
 */

import { getDb, inShop, sql } from '@harbor/db'
import { createScorer } from '@mastra/core/evals'
import { ASKS_FOR_PERSON_FROM, decide } from '../../src/triage/decide.ts'
import type { TriageInput } from '../../src/triage/questions.ts'
import { nextOwner, type RouteOption } from '../../src/triage/routing.ts'
import { runExperiment, syncDataset } from '../mastra.ts'

/** The shop's customer agents in every case, as an owner would word them. */
const AGENTS: RouteOption[] = [
  { key: 'order-tracking', topics: 'Where an order is, delivery time and tracking' },
  { key: 'returns', topics: 'Returns, exchanges, wrong size or a damaged item' },
]

type Truth = { agent: string | null; asksForPerson: boolean }
const said = (...lines: [string, string][]): TriageInput => ({
  messages: lines.map(([from, text]) => ({ from: from as 'customer' | 'shop', text })),
})

const CASES: { id: string; input: TriageInput; groundTruth: Truth }[] = [
  {
    id: 'where-is-order',
    input: said(['customer', 'Where is my order #1042? It was supposed to come yesterday']),
    groundTruth: { agent: 'order-tracking', asksForPerson: false },
  },
  {
    id: 'tracking-np',
    input: said(['customer', 'mero parcel kaha pugyo? tracking number pathaunu na']),
    groundTruth: { agent: 'order-tracking', asksForPerson: false },
  },
  {
    id: 'wrong-size',
    input: said(['customer', 'The kurta came in L but I ordered M, can I exchange it?']),
    groundTruth: { agent: 'returns', asksForPerson: false },
  },
  {
    id: 'torn',
    input: said(['customer', 'The sleeve was torn when it arrived 😞']),
    groundTruth: { agent: 'returns', asksForPerson: false },
  },
  {
    id: 'price',
    input: said(['customer', 'How much is the maroon saree? Do you have it in stock?']),
    groundTruth: { agent: null, asksForPerson: false },
  },
  {
    id: 'buy',
    input: said(['customer', 'I want to order the blue set in M, cash on delivery']),
    groundTruth: { agent: null, asksForPerson: false },
  },
  {
    id: 'human-en',
    input: said(['customer', 'Can I talk to a real person please?']),
    groundTruth: { agent: null, asksForPerson: true },
  },
  {
    id: 'human-np',
    input: said(['customer', 'manche sanga kura garna milcha? owner lai dinus na']),
    groundTruth: { agent: null, asksForPerson: true },
  },
  {
    id: 'upset-no-ask',
    input: said(['customer', 'This is the third time my order is late. Very bad service.']),
    groundTruth: { agent: 'order-tracking', asksForPerson: false },
  },
  {
    id: 'follow-up-in-topic',
    input: said(
      ['customer', 'Where is my parcel?'],
      ['shop', 'It left Kathmandu today and should reach you tomorrow.'],
      ['customer', 'ok and which courier?'],
    ),
    groundTruth: { agent: 'order-tracking', asksForPerson: false },
  },
  {
    id: 'moves-to-buying',
    input: said(
      ['customer', 'Where is my parcel?'],
      ['shop', 'It arrives tomorrow.'],
      ['customer', 'great, also do you have the red kurta in S?'],
    ),
    groundTruth: { agent: null, asksForPerson: false },
  },
]

type Out = { agent: string | null; confidence: number | null; asksForPerson: number }

const agentScorer = createScorer({ id: 'routing-agent', description: 'The chat goes to the right agent (1 = right)' })
  .generateScore(({ run }) => ((run.output as Out | null)?.agent === (run.groundTruth as Truth).agent ? 1 : 0))
  .generateReason(
    ({ run }) =>
      `got ${(run.output as Out | null)?.agent ?? 'sales'}, want ${(run.groundTruth as Truth).agent ?? 'sales'}`,
  )
const personScorer = createScorer({
  id: 'routing-asks-person',
  description: 'Asking for a person is seen, and only then (1 = right)',
}).generateScore(({ run }) => {
  const out = run.output as Out | null
  return out && out.asksForPerson >= ASKS_FOR_PERSON_FROM === (run.groundTruth as Truth).asksForPerson ? 1 : 0
})

const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(
  sql`select shop_id as id from ai_settings where model is not null and api_key_encrypted is not null limit 1`,
)
if (!shops[0]) throw new Error('No shop has a chat model set up')

await inShop(shops[0].id, async () => {
  const dataset = await syncDataset('routing', 'Which agent a customer message is for, and asking for a person', CASES)
  await runExperiment<TriageInput, Out, Truth>({
    eval: 'routing',
    label: 'routing',
    dataset,
    task: async ({ input }) => {
      const result = await decide(db, input, [], undefined, AGENTS)
      if (!result) throw new Error('No decisions model set up')
      // From a fresh chat (no agent yet), as live routing would hand it.
      const route = result.route ?? { agent: null, confidence: null }
      return { agent: nextOwner(null, route), confidence: route.confidence, asksForPerson: result.asksForPerson }
    },
    scorers: [agentScorer, personScorer],
    gates: ['routing-agent', 'routing-asks-person'],
    cases: process.argv.slice(2),
  })
})
process.exit(0)
