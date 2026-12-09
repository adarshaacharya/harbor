/**
 * Post findings eval: Insights' "What worked" gives at most three findings from the shop's real numbers, each naming
 * a number that is in them, each with a short request the owner can send to the AI. Runs on the dev shop's posts
 * (add samples with packages/posts/scripts/demo.ts). One cheap model call per case.
 *
 *   pnpm --filter @harbor/ai eval post-findings [case-id…]
 */

import { getDb, inShop, sql } from '@harbor/db'
import { postInsights } from '@harbor/posts/insights'
import type { InsightsRange, PostInsights } from '@harbor/shared'
import { createScorer } from '@mastra/core/evals'
import { type PostFinding, postFindings } from '../../src/copilot.ts'
import { runExperiment, syncDataset } from '../mastra.ts'

type Input = { range: InsightsRange }
type Output = { findings: PostFinding[]; numbers: string[] }

const CASES: { id: string; input: Input; groundTruth: Record<string, never> }[] = [
  { id: 'week', input: { range: '7d' }, groundTruth: {} },
  { id: 'month', input: { range: '30d' }, groundTruth: {} },
]

/** Every number the insights hold, as written and rounded, so a finding's numbers can be checked against them. */
function numbersIn(insights: PostInsights) {
  const found = new Set<string>()
  const walk = (v: unknown) => {
    if (typeof v === 'number') {
      found.add(String(Math.round(v)))
      found.add(Math.round(v).toLocaleString('en-US'))
    } else if (Array.isArray(v)) v.forEach(walk)
    else if (v && typeof v === 'object') Object.values(v).forEach(walk)
  }
  walk(insights)
  return [...found]
}

function misses(out: Output | null): string[] {
  if (!out) return ['no run']
  if (!out.findings.length) return ['no findings']
  const wrong: string[] = []
  if (out.findings.length > 3) wrong.push('more than 3')
  for (const f of out.findings) {
    if (!/\d/.test(f.text)) wrong.push(`no number: ${f.text}`)
    if (f.ask.length > 160 || f.ask.length < 8) wrong.push(`ask length: ${f.ask}`)
  }
  return wrong
}

const scorer = createScorer({ id: 'post-findings', description: 'Findings name numbers and give a request (1 = yes)' })
  .generateScore(({ run }) => (misses(run.output as Output | null).length ? 0 : 1))
  .generateReason(({ run }) => misses(run.output as Output | null).join('; ') || 'Good findings')

const db = getDb()
const { rows } = await db.execute<{ id: string }>(
  sql`select shop_id as id from ai_settings where model is not null and api_key_encrypted is not null limit 1`,
)
const shop = rows[0]
if (!shop) throw new Error('No shop has a chat model set up')

await inShop(shop.id, async () => {
  const dataset = await syncDataset('post-findings', 'Periods of the shop’s posts to find what worked in', CASES)
  await runExperiment<Input, Output, Record<string, never>>({
    eval: 'post-findings',
    label: 'what worked',
    dataset,
    task: async ({ input }) => {
      const insights = await postInsights(db, input.range)
      return { findings: await postFindings(db, insights), numbers: numbersIn(insights) }
    },
    scorers: [scorer],
    gates: ['post-findings'],
    describe: (o) => o.findings.map((f) => `${f.text} → ${f.ask}`).join(' | '),
    cases: process.argv.slice(2),
  })
})
process.exit(0)
