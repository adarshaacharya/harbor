/**
 * Background jobs eval: the helper the assistant hands long jobs to (agents/shop-job.ts), given a whole job as the
 * assistant would, in the dev shop. Checks its report's first line, which the job's card and bell item show on their
 * own: a short result with its number, not "Done…". A Mastra experiment with an inline task.
 *
 *   pnpm --filter @harbor/ai eval background-jobs [case-id…]
 */
import { randomUUID } from 'node:crypto'
import { getDb, inShop, sql } from '@harbor/db'
import type { BackgroundTask } from '@mastra/core/background-tasks'
import { createScorer } from '@mastra/core/evals'
import { RequestContext } from '@mastra/core/request-context'
import { JOB_AGENT_KEY, jobReport, jobResult } from '../../src/agents/shop-job.ts'
import { getMastra } from '../../src/index.ts'
import { runExperiment, syncDataset } from '../mastra.ts'

type Output = { line: string; report: string }

const CASES = [
  {
    id: 'products-without-sizes',
    input:
      'Products with no sizes\nGo through every active product and find the ones with no size variants (only a default one). Save a CSV of them.',
    groundTruth: {},
  },
  {
    id: 'repeat-customers',
    input:
      'Customers who ordered more than once\nFind every customer with more than one order (cancelled ones excluded), with how many orders and their total spend. Save it as a CSV.',
    groundTruth: {},
  },
]

/** Why the report's first line wouldn't do as a card's result, or nothing when it would. */
function misses(output: Output | null): string[] {
  if (!output?.line) return ['no report']
  const out: string[] = []
  if (output.line.split(/\s+/).length > 12) out.push('over 12 words')
  if (!/\d/.test(output.line)) out.push('no number')
  if (/^(done|finished|completed|job (is )?(done|complete))\b/i.test(output.line)) out.push('opens with "done"')
  return out
}

const lineScorer = createScorer({
  id: 'job-report-line',
  description: 'The report opens with the result: under 12 words, with its number, not "Done…" (1 = yes)',
})
  .generateScore(({ run }) => (misses(run.output as Output | null).length ? 0 : 1))
  .generateReason(({ run }) => misses(run.output as Output | null).join('; ') || 'A result line')

const db = getDb()
const { rows } = await db.execute<{ id: string }>(
  sql`select shop_id as id from ai_settings where model is not null and api_key_encrypted is not null limit 1`,
)
const shop = rows[0]
if (!shop) throw new Error('No shop has a chat model set up')

await inShop(shop.id, async () => {
  const dataset = await syncDataset('background-jobs', 'A whole job handed to the background helper', CASES)
  await runExperiment<string, Output, Record<string, never>>({
    eval: 'background-jobs',
    label: 'job reports',
    dataset,
    task: async ({ input }) => {
      const rc = new RequestContext()
      // What the assistant's handoff gives a job (startJob): its shop, and the teammate it works for.
      rc.set('shopId', shop.id)
      rc.set('userId', `eval-jobs-${randomUUID()}`)
      rc.set('userName', 'Eval')
      rc.set('role', 'owner')
      rc.set('sharedFiles', [])
      const assistant = getMastra().getAgentById('shop-assistant')
      const job = (await assistant.listAgents({ requestContext: rc }))[JOB_AGENT_KEY]
      if (!job) throw new Error('The assistant has no background helper')
      const run = await job.generate(input, { requestContext: rc })
      // Read the way the job's card reads a finished job: Mastra's subagent result, built as it builds it.
      const task = {
        result: {
          text: run.text,
          subAgentToolResults: (run.toolResults ?? []).map((r) => ({
            toolName: r.payload.toolName,
            args: r.payload.args,
          })),
        },
      } as unknown as BackgroundTask
      return { line: jobResult(task) ?? '', report: jobReport(task) }
    },
    scorers: [lineScorer],
    gates: ['job-report-line'],
    describe: (o) => o.line,
    cases: process.argv.slice(2),
  })
})
process.exit(0)
