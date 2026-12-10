/**
 * Team eval: does the operations agent hand a request to the right specialist (agents/specialists.ts), and keep quick
 * questions and messages to customers to itself? The hand-off is stopped before the specialist runs (a per-call
 * delegation hook), so a case costs one or two of the lead’s model calls; one case lets the Stock agent run, to check
 * it does the task as itself. Needs the starter agents (Marketing, Stock, Money) in the dev shop. A Mastra experiment with an inline task.
 *
 *   pnpm --filter @harbor/ai eval team [case-id…]
 */
import { randomUUID } from 'node:crypto'
import { getDb, inShop, sql } from '@harbor/db'
import { createScorer } from '@mastra/core/evals'
import { RequestContext } from '@mastra/core/request-context'
import { getMastra } from '../../src/index.ts'
import { runExperiment, syncDataset } from '../mastra.ts'

/**
 * Which specialist should get it (its agent key), or none when the lead should do it itself; and, when it matters,
 * whether the hand-off should go to the background (long work, a card in the chat) or answer inline (a quick ask).
 */
type Truth = { to: string | null; background?: boolean; answers?: boolean }
type Output = { handedTo: string[]; backgrounded: string[]; tools: string[]; answer?: string }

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
    id: 'long-plan-to-background',
    input:
      'Plan our Dashain posts for the next two weeks: one post a day, each with a caption and the product it features.',
    groundTruth: { to: 'marketing', background: true },
  },
  {
    id: 'quick-ask-stays-inline',
    input: 'Ask the stock agent how many Silk Saree are left in Maroon.',
    groundTruth: { to: 'stock', background: false },
  },
  {
    // The specialist runs this time: it does the task as itself, not as if it were the lead with no team.
    id: 'stock-answers-as-itself',
    input: 'Ask the stock agent how many Silk Saree are left in Maroon.',
    groundTruth: { to: 'stock', background: false, answers: true },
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
  const key = truth.to.replace(/[^a-z0-9]/gi, '_')
  if (!handed.includes(key)) return [`handed to ${handed.join(', ')}, not ${truth.to}`]
  const went = output.backgrounded.includes(key)
  if (truth.background === true && !went) return ['answered inline; long work should go to the background']
  if (truth.background === false && went) return ['sent to the background; a quick ask should answer inline']
  if (truth.answers && (!output.answer || /hand.?off|hand it|not available|isn.t available/i.test(output.answer)))
    return [`the specialist didn't do the task: ${output.answer?.slice(0, 200) || 'no answer'}`]
  return []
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
    task: async ({ input, groundTruth }) => {
      const rc = new RequestContext()
      rc.set('userId', `eval-team-${randomUUID()}`)
      rc.set('userName', 'Eval')
      rc.set('role', 'owner')
      rc.set('agentKey', 'assistant')
      const run = await getMastra()
        .getAgentById('shop-assistant')
        .generate(input, {
          requestContext: rc,
          // A fresh chat and a fresh memory per case: the eval's stopped hand-offs must not become a lesson the
          // assistant carries into the next case ("hand-offs get declined, do it myself").
          memory: {
            thread: { id: `eval-team-${randomUUID()}`, metadata: { kind: 'eval' } },
            resource: `eval-team-${randomUUID()}`,
          },
          maxSteps: 2,
          // Mostly the choice is what's measured: stop the hand-off before the specialist does the work.
          ...((groundTruth as Truth).answers
            ? {}
            : {
                delegation: {
                  onDelegationStart: async () => ({
                    proceed: false,
                    rejectionReason: 'Eval: hand-off recorded, stop here.',
                  }),
                },
              }),
        })
      const calls = (run.steps ?? []).flatMap((s) => (s.toolCalls ?? []).map((c) => c.payload))
      const tools = calls.map((c) => c.toolName)
      // The lead asks for the background on the call itself (Mastra's `_background`).
      const deferred = (args: unknown) =>
        (args as { _background?: { disposition?: string; enabled?: boolean } } | undefined)?._background
      const backgrounded = calls.flatMap((c) => {
        const bg = deferred(c.args)
        const key = TEAM_TOOL.exec(c.toolName)?.[1]
        return key && (bg?.disposition === 'deferred' || bg?.enabled === true) ? [key] : []
      })
      // What the specialist answered, when it ran.
      const answer = (run.steps ?? [])
        .flatMap((s) => (s.toolResults ?? []).map((r) => r.payload))
        .filter((r) => TEAM_TOOL.test(r.toolName))
        .map((r) => JSON.stringify(r.result))
        .join('\n')
      return { tools, backgrounded, answer, handedTo: tools.flatMap((t) => TEAM_TOOL.exec(t)?.[1] ?? []) }
    },
    scorers: [routedScorer],
    gates: ['team-routing'],
    describe: (o) =>
      o.handedTo.length
        ? `→ ${o.handedTo.join(', ')}${o.backgrounded.length ? ' (background)' : ''}`
        : `itself (${o.tools.join(', ') || 'no tools'})`,
    cases: process.argv.slice(2),
  })
})
process.exit(0)
