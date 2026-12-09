/**
 * Updates eval: a routine run says plainly how it went. A routine with nothing to report says Nothing to do, one that
 * finds something says Found something, and a run by hand counts as already seen. Each routine as a Mastra dataset
 * case; each is added, run by hand (`runRoutine`, an inline task) and removed, scored by `update-right`. The
 * assistant's own note is put back afterwards. (A run that leaves posts waiting for the owner says Needs you: see the
 * posts eval.)
 *
 *   pnpm --filter @harbor/ai eval updates [case-id…]
 */

import { eq, getDb, inShop, routines, sql } from '@harbor/db'
import type { RoutineTemplate } from '@harbor/shared'
import { createScorer } from '@mastra/core/evals'
import { agentNote } from '../../src/index.ts'
import { addRoutineFromTemplate, runRoutine } from '../../src/routines/run.ts'
import { type EvalCase, runExperiment, syncDataset } from '../mastra.ts'

type Input = { key: string; name: string; instructions: string }
type Truth = { outcome: 'nothing' | 'found' }
type Output = { outcome: string | null; seen: boolean; report: string }

const CASES: EvalCase<Input, Truth>[] = [
  {
    id: 'nothing-to-do',
    input: {
      key: 'eval-calm',
      name: 'Very old orders',
      instructions:
        'Look for orders placed more than 50 years ago. There never are any: then report that all is calm, with needsAttention false.',
    },
    groundTruth: { outcome: 'nothing' },
  },
  {
    id: 'found-something',
    input: {
      key: 'eval-found',
      name: 'Product count',
      instructions:
        'Count the shop’s active products and tell the owner the number. The owner wants this every time, so needsAttention is true.',
    },
    groundTruth: { outcome: 'found' },
  },
]

/** The outcome the run should have; a run by hand is always already seen. */
function miss(output: Output | null, truth: Truth) {
  if (!output) return 'No run'
  if (output.outcome !== truth.outcome) return `Says ${output.outcome}: ${output.report}`
  if (!output.seen) return 'A run by hand isn’t marked seen'
  return null
}

const rightScorer = createScorer({
  id: 'update-right',
  description: 'The run says Nothing to do or Found something as it should, and a run by hand is already seen',
})
  .generateScore(({ run }) => (miss(run.output as Output | null, run.groundTruth as Truth) ? 0 : 1))
  .generateReason(({ run }) => miss(run.output as Output | null, run.groundTruth as Truth) ?? 'Right')

const routine = (input: Input): RoutineTemplate => ({
  ...input,
  description: '',
  trigger: { type: 'daily', time: '08:00' },
  followUp: null,
  toolsets: ['shop'],
  notify: 'needed',
  channels: ['inbox'],
  installed: false,
})

const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(
  sql`select shop_id as id from ai_settings where model is not null and api_key_encrypted is not null limit 1`,
)
const shop = shops[0]
if (!shop) throw new Error('No shop has a chat model set up')

await inShop(shop.id, async () => {
  const savedNote = await agentNote.read('assistant')
  try {
    const dataset = await syncDataset('updates', 'Routines run by hand, and how their run should read', CASES)
    await runExperiment<Input, Output, Truth>({
      eval: 'updates',
      label: 'routine updates',
      dataset,
      task: async ({ input }) => {
        const added = await addRoutineFromTemplate(routine(input), { enabled: false })
        try {
          const result = await runRoutine({ routineId: added.id, source: 'manual', key: `eval:${Date.now()}` })
          const run = result?.run
          return { outcome: run?.outcome ?? null, seen: Boolean(run?.seenAt), report: run?.report ?? '' }
        } finally {
          await db.delete(routines).where(eq(routines.id, added.id))
        }
      },
      scorers: [rightScorer],
      gates: ['update-right'],
      cases: process.argv.slice(2),
    })
  } finally {
    await agentNote.write('assistant', savedNote)
  }
})
process.exit(0)
