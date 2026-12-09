/**
 * Job draft eval: does "Describe it" on the New routine page turn an owner's words into the right schedule, tools and
 * "tell me" choice, and spot when they really describe reacting to an event? The owner's words as a Mastra dataset,
 * with what the draft must have as each case's truth; each runs `draftJob` (an inline task), scored by
 * `job-draft-right`. Real model calls; nothing is saved.
 *
 *   pnpm --filter @harbor/ai eval job-draft [case-id…]
 */

import { getDb, getWorkspace, inShop, sql } from '@harbor/db'
import { createScorer } from '@mastra/core/evals'
import { draftJob, type JobDraft } from '../../src/index.ts'
import { type EvalCase, runExperiment, syncDataset } from '../mastra.ts'

/**
 * What the draft must have: these fields equal; `days` and `toolsets` among its own; `date: 'tomorrow'` is tomorrow
 * on the shop's clock; `runbook` asks for the Goal and Report parts in its instructions.
 */
type Truth = Partial<Pick<JobDraft, 'when' | 'time' | 'hours' | 'notify' | 'isEvent' | 'days' | 'toolsets'>> & {
  date?: 'tomorrow'
  runbook?: true
}
type Output = { draft: JobDraft; tomorrow: string }

const CASES: EvalCase<string, Truth>[] = [
  {
    id: 'daily-morning',
    input: 'Every morning at 8, tell me which products are almost out of stock',
    groundTruth: { when: 'daily', time: '08:00' },
  },
  {
    id: 'weekly-friday',
    input: 'Every Friday at 6pm, tell me what sold slowly this week',
    groundTruth: { when: 'weekly', time: '18:00', days: [5] },
  },
  {
    id: 'check-in',
    input: 'Keep an eye on waiting chats every 2 hours and only tell me if something is stuck',
    groundTruth: { when: 'hourly', hours: 2, notify: 'needed' },
  },
  {
    id: 'files',
    input: 'Every Monday make me an Excel of last week’s orders for my accountant',
    groundTruth: { toolsets: ['files'], when: 'weekly' },
  },
  {
    id: 'every-time',
    input: 'Daily at 9pm send me a sales summary, every time even if it was quiet',
    groundTruth: { notify: 'always', time: '21:00' },
  },
  {
    id: 'is-event',
    input: 'When an order is cancelled, tell me why if the chat says',
    groundTruth: { isEvent: true },
  },
  {
    id: 'once-tomorrow',
    input: 'Remind me tomorrow at 10am to call the fabric supplier',
    groundTruth: { when: 'once', time: '10:00', date: 'tomorrow' },
  },
  {
    id: 'runbook-shape',
    input: 'Each morning check unpaid cash on delivery orders older than 3 days',
    groundTruth: { runbook: true },
  },
]

/** Each way the draft differs from what the case needs. */
function misses(output: Output | null, truth: Truth): string[] {
  if (!output) return ['no draft']
  const d = output.draft
  const out: string[] = []
  for (const key of ['when', 'time', 'hours', 'notify', 'isEvent'] as const)
    if (truth[key] !== undefined && d[key] !== truth[key]) out.push(`${key} ${d[key]}`)
  if (truth.days?.some((day) => !d.days.includes(day))) out.push(`days ${d.days}`)
  if (truth.toolsets?.some((t) => !d.toolsets.includes(t))) out.push(`toolsets ${d.toolsets}`)
  if (truth.date === 'tomorrow' && d.date !== output.tomorrow) out.push(`date ${d.date}`)
  if (truth.runbook && (!/goal/i.test(d.instructions) || !/report/i.test(d.instructions)))
    out.push('runbook lacks Goal/Report')
  return out
}

const rightScorer = createScorer({
  id: 'job-draft-right',
  description: 'The drafted routine has the schedule, tools and "tell me" choice the owner described (1 = right)',
})
  .generateScore(({ run }) => (misses(run.output as Output | null, run.groundTruth as Truth).length ? 0 : 1))
  .generateReason(({ run }) => misses(run.output as Output | null, run.groundTruth as Truth).join('; ') || 'Right')

const db = getDb()
const { rows } = await db.execute<{ id: string }>(
  sql`select shop_id as id from ai_settings where model is not null and api_key_encrypted is not null limit 1`,
)
const shop = rows[0]
if (!shop) throw new Error('No shop has a chat model set up')

await inShop(shop.id, async () => {
  const { timezone } = await getWorkspace(db)
  const dataset = await syncDataset('job-draft', 'An owner’s words for a routine, and what its draft must have', CASES)
  await runExperiment<string, Output, Truth>({
    eval: 'job-draft',
    label: 'routine drafts',
    dataset,
    task: async ({ input }) => ({
      draft: await draftJob(input),
      // Tomorrow on the shop's clock, when the draft was made.
      tomorrow: new Intl.DateTimeFormat('en-CA', { timeZone: timezone, dateStyle: 'short' }).format(
        new Date(Date.now() + 86_400_000),
      ),
    }),
    scorers: [rightScorer],
    gates: ['job-draft-right'],
    cases: process.argv.slice(2),
  })
})
process.exit(0)
