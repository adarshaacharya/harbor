/**
 * Saved reports eval: the two places a saved report uses AI.
 *
 * - Repair: a report whose steps name a column the orders table doesn't have ("state", as if it were renamed from
 *   "status") breaks; the run's one repair try must fix it so the run finishes with the same files, the fixed steps
 *   saved, and the run marked repaired. Once for a table-only report, once for one whose Python script breaks.
 * - Summary: the note on what changed must name the biggest move with its numbers, use only numbers it was given,
 *   stay within two lines, and say so when nothing moved.
 *
 * Real model calls and sandbox runs on the dev shop; the reports it makes are deleted afterwards.
 *
 *   pnpm --filter @harbor/ai eval saved-reports [case-id…]
 */
import { deleteReport, getDb, inShop, reportFilePaths, saveReport, sql } from '@harbor/db'
import type { ReportFigures, ReportRecipe } from '@harbor/shared'
import { deleteUpload, readUpload } from '@harbor/storage'
import { runReport } from '../../src/index.ts'
import { summarizeChange } from '../../src/reports/summary.ts'
import { runExperiment, syncDataset } from '../mastra.ts'
import { namedChecksScorer } from '../named-checks.ts'

const db = getDb()
const { rows } = await db.execute<{ id: string }>(
  sql`select shop_id as id from ai_settings where model is not null and api_key_encrypted is not null limit 1`,
)
const shop = rows[0]
if (!shop) throw new Error('No shop has a chat model set up')

const BROKEN_TABLE: ReportRecipe = {
  queries: [
    { sql: 'select state, count(*)::int as orders from orders group by state order by state', file: 'orders.csv' },
  ],
  commands: [],
  outputs: [{ path: 'data/orders.csv', kind: 'csv' }],
}

const BROKEN_SCRIPT: ReportRecipe = {
  queries: [{ sql: 'select status, created_at from orders', file: 'orders.csv' }],
  commands: [
    [
      "cat > report.py <<'EOF'",
      'import json, pandas as pd',
      "df = pd.read_csv('data/orders.csv')",
      // The data's column is "status"; the script still says "state", so it fails with a KeyError.
      "out = df.groupby('state').size().reset_index(name='orders')",
      "out.to_csv('out/by-status.csv', index=False)",
      "print(json.dumps({'orders': int(out['orders'].sum())}))",
      'EOF',
    ].join('\n'),
    'python3 report.py',
  ],
  outputs: [{ path: 'out/by-status.csv', kind: 'csv' }],
}

type Input =
  | { kind: 'repair'; recipe: ReportRecipe }
  | { kind: 'summary'; before: ReportFigures; now: ReportFigures; tables: { before: string; now: string } }

type Output = {
  status?: string
  repaired?: boolean
  files?: string[]
  header?: string
  recipe?: ReportRecipe
  error?: string | null
  summary?: string | null
  /** The numbers the summary was given. */
  given?: number[]
}

const numbersIn = (text: string) => (text.match(/\d+(?:[.,]\d+)?/g) ?? []).map((n) => Number(n.replace(',', '')))

const checks = namedChecksScorer<Output>(
  'saved-reports-checks',
  'Share of the checks passed: repairs finish with the same files and save the fix; summaries say what moved',
  {
    'the run finishes': (o) => o.status === 'done',
    'it is marked repaired': (o) => o.repaired === true,
    'the same file comes out': (o) =>
      (o.files ?? []).includes('orders.csv') || (o.files ?? []).includes('by-status.csv'),
    'the table still counts orders by status': (o) =>
      /orders/i.test(o.header ?? '') && /status|state/i.test(o.header ?? ''),
    'the fixed steps are saved': (o) =>
      Boolean(o.recipe) &&
      [...(o.recipe?.queries ?? []).map((q) => q.sql), ...(o.recipe?.commands ?? [])].some((s) => /status/.test(s)),
    'it names the biggest move': (o) => /pending/i.test(o.summary ?? '') && /11/.test(o.summary ?? ''),
    'it uses only the numbers given': (o) => numbersIn(o.summary ?? '').every((n) => o.given?.includes(n)),
    'at most two lines': (o) => (o.summary ?? '').trim().split('\n').filter(Boolean).length <= 2,
    'it says nothing moved': (o) =>
      /no change|nothing (has )?changed|unchanged|same as|didn.t change|no movement/i.test(o.summary ?? ''),
  },
)

const REPAIR_CHECKS = [
  'the run finishes',
  'it is marked repaired',
  'the same file comes out',
  'the table still counts orders by status',
  'the fixed steps are saved',
]

await inShop(shop.id, async () => {
  const dataset = await syncDataset(
    'saved-reports',
    'Saved reports: fixing broken steps, and the note on what changed',
    [
      { id: 'repair-table', input: { kind: 'repair', recipe: BROKEN_TABLE }, groundTruth: { checks: REPAIR_CHECKS } },
      { id: 'repair-script', input: { kind: 'repair', recipe: BROKEN_SCRIPT }, groundTruth: { checks: REPAIR_CHECKS } },
      {
        id: 'summary-moved',
        input: {
          kind: 'summary',
          before: { 'orders.csv': 4 },
          now: { 'orders.csv': 4 },
          tables: {
            before: 'status,orders\npending,6\nconfirmed,9\nfulfilled,30\ncancelled,2',
            now: 'status,orders\npending,11\nconfirmed,9\nfulfilled,31\ncancelled,2',
          },
        },
        groundTruth: { checks: ['it names the biggest move', 'it uses only the numbers given', 'at most two lines'] },
      },
      {
        id: 'summary-nothing-moved',
        input: {
          kind: 'summary',
          before: { 'orders.csv': 4 },
          now: { 'orders.csv': 4 },
          tables: {
            before: 'status,orders\npending,6\nconfirmed,9',
            now: 'status,orders\npending,6\nconfirmed,9',
          },
        },
        groundTruth: { checks: ['it says nothing moved', 'it uses only the numbers given', 'at most two lines'] },
      },
    ],
  )

  await runExperiment<Input, Output, { checks: string[] }>({
    eval: 'saved-reports',
    label: 'saved reports',
    dataset,
    task: async ({ input }) => {
      if (input.kind === 'summary') {
        const summary = await summarizeChange({
          title: 'Orders by status',
          before: input.before,
          now: input.now,
          tables: { before: { 'orders.csv': input.tables.before }, now: { 'orders.csv': input.tables.now } },
        })
        const given = [
          ...Object.values(input.before),
          ...Object.values(input.now),
          ...numbersIn(input.tables.before),
          ...numbersIn(input.tables.now),
        ]
        // Moves are differences of given numbers: those count as given too.
        const moves = given.flatMap((a) => given.map((b) => Math.abs(a - b)))
        return { summary, given: [...given, ...moves] }
      }
      const id = await saveReport(db, {
        title: 'Eval: orders by status',
        question: 'How many orders in each status?',
        recipe: input.recipe,
      })
      try {
        const result = await runReport(id, 'manual')
        const [run] = (
          await db.execute<{
            status: string
            repaired: boolean
            files: { name: string; path: string }[]
            error: string | null
          }>(
            sql`select status, repaired, files, error from report_runs where report_id = ${id} order by started_at desc limit 1`,
          )
        ).rows
        const [saved] = (await db.execute<{ recipe: ReportRecipe }>(sql`select recipe from reports where id = ${id}`))
          .rows
        const first = run?.files[0]
        const header = first ? new TextDecoder().decode((await readUpload(first.path)).bytes).split('\n')[0] : undefined
        return {
          status: run?.status,
          repaired: run?.repaired,
          files: run?.files.map((f) => f.name),
          header,
          recipe: saved?.recipe,
          error: result && !result.ok ? result.error : (run?.error ?? null),
        }
      } finally {
        for (const path of await reportFilePaths(db, id)) await deleteUpload(path).catch(() => undefined)
        await deleteReport(db, id)
      }
    },
    scorers: [checks],
    thresholds: { 'saved-reports-checks': { min: 1 } },
    cases: process.argv.slice(2),
    describe: (o) =>
      o.summary !== undefined
        ? `summary: ${o.summary}`
        : `${o.status}${o.repaired ? ' (repaired)' : ''} ${o.files?.join(', ') ?? ''} ${o.error ?? ''}`,
  })
})
process.exit(0)
