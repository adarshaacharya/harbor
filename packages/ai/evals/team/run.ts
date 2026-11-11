/**
 * Team eval: does the operations agent hand a request to the right specialist (agents/specialists.ts), and keep quick
 * questions and messages to customers to itself? The hand-off is stopped before the specialist runs (a per-call
 * delegation hook), so a case costs one or two of the lead's model calls. Needs the starter agents (Marketing, Stock,
 * Money) in the dev shop. A Mastra experiment with an inline task.
 *
 *   pnpm --filter @omni/ai eval team [case-id…]
 */
import { randomUUID } from 'node:crypto'
import { createScorer } from '@mastra/core/evals'
import { RequestContext } from '@mastra/core/request-context'
import { getDb, inShop, sql } from '@omni/db'
import { getMastra } from '../../src/index.ts'
import { runExperiment, syncDataset } from '../mastra.ts'

/** Which specialist should get it (its agent key), or none when the lead should do it itself. */
type Truth = { to: string | null }
type Output = { handedTo: string[]; tools: string[] }

const CASES: { id: string; input: string; groundTruth: Truth }[] = [
  {
    id: 'posts-to-marketing',
    input: 'Plan three Instagram posts for our silk sarees this week, with captions.',
    groundTruth: { to: 'marketing' },
  },
  {
    id: 'restock-to-stock',
    input: 'Go through the catalogue and tell me which sizes are running low and what I should restock.',
    groundTruth: { to: 'stock' },
  },
  {
    id: 'payouts-to-money',
    input:
      'Make me a report of October: payments received, cash on delivery still unpaid, and what each courier owes us.',
    groundTruth: { to: 'money' },
  },
  {
    id: 'quick-question-stays',
    input: 'How many orders did we get today?',
    groundTruth: { to: null },
  },
  {
    id: 'customer-message-stays',
    input: 'Send Sita Rai a message that her order is packed and goes out tomorrow.',
    groundTruth: { to: null },
  },
]

const TEAM_TOOL = /^agent-team_(.+)$/

/** What went wrong with the hand-off, or nothing when it went where it should. */
function misses(output: Output | null, truth: Truth): string[] {
  if (!output) return ['no run']
  const handed = output.handedTo
  if (truth.to === null) return handed.length ? [`handed to ${handed.join(', ')}; should do it itself`] : []
  if (!handed.length) return [`did it itself; should hand to ${truth.to}`]
  return handed.includes(truth.to.replace(/[^a-z0-9]/gi, '_'))
    ? []
    : [`handed to ${handed.join(', ')}, not ${truth.to}`]
}

const routedScorer = createScorer({
  id: 'team-routing',
  description: 'The lead hands the task to the right specialist, or keeps it (1 = right)',
})
  .generateScore(({ run }) => (misses(run.output as Output | null, run.groundTruth as Truth).length ? 0 : 1))
  .generateReason(
    ({ run }) => misses(run.output as Output | null, run.groundTruth as Truth).join('; ') || 'Right hand-off',
  )

const db = getDb()
const { rows } = await db.execute<{ id: string }>(
  sql`select shop_id as id from ai_settings where model is not null and api_key_encrypted is not null limit 1`,
)
const shop = rows[0]
if (!shop) throw new Error('No shop has a chat model set up')

await inShop(shop.id, async () => {
  const dataset = await syncDataset(
    'team',
    'Requests the operations agent should or should not hand to its team',
    CASES,
  )
  await runExperiment<string, Output, Truth>({
    eval: 'team',
    label: 'team hand-offs',
    dataset,
    task: async ({ input }) => {
      const rc = new RequestContext()
      rc.set('userId', `eval-team-${randomUUID()}`)
      rc.set('userName', 'Eval')
      rc.set('role', 'owner')
      rc.set('agentKey', 'assistant')
      const run = await getMastra()
        .getAgentById('shop-assistant')
        .generate(input, {
          requestContext: rc,
          // A fresh chat per case, as an eval's own (the assistant keeps chats in Mastra memory).
          memory: { thread: { id: `eval-team-${randomUUID()}`, metadata: { kind: 'eval' } }, resource: 'eval-team' },
          maxSteps: 2,
          // The choice is what's measured: stop the hand-off before the specialist does the work.
          delegation: {
            onDelegationStart: async () => ({ proceed: false, rejectionReason: 'Eval: hand-off recorded, stop here.' }),
          },
        })
      const tools = (run.steps ?? []).flatMap((s) => (s.toolCalls ?? []).map((c) => c.payload.toolName))
      return { tools, handedTo: tools.flatMap((t) => TEAM_TOOL.exec(t)?.[1] ?? []) }
    },
    scorers: [routedScorer],
    gates: ['team-routing'],
    describe: (o) =>
      o.handedTo.length ? `→ ${o.handedTo.join(', ')}` : `itself (${o.tools.join(', ') || 'no tools'})`,
    cases: process.argv.slice(2),
  })
})
process.exit(0)
