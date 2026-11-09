/**
 * Our evals on Mastra's eval pipeline (docs/mastra-adoption.md, "Evals"):
 *
 * - the cases are a Mastra **dataset**, kept the same as the cases in code: every change is a new dataset version,
 *   so an older run can be repeated exactly;
 * - each run is an **experiment**: every case goes through the task, then the scorers, and the results are stored,
 *   to compare runs (in Studio, or `compareExperiments`);
 * - Mastra's **gate and threshold** rules decide the verdict: a gate must score 1 on every case it could score; a
 *   threshold bounds a scorer's average (an upper bound for "chance of a problem" scorers, where 0 is best). For the
 *   history line, a case counts as passed when it meets every gate and bound on its own.
 *
 * The task is usually ours (an inline task): it opens the shop and says who is asking, which a registered agent
 * target can't. A registered workflow that needs neither (triage) is the experiment's target instead.
 */
import { getMastra } from '../src/index.ts'
import { recordEval } from './lib.ts'

export type EvalCase<I, G = unknown> = {
  /** Stable id: the dataset item's external id, so an edited case updates in place. */
  id: string
  input: I
  groundTruth?: G
  metadata?: Record<string, unknown>
}

type Dataset = Awaited<ReturnType<ReturnType<typeof getMastra>['datasets']['get']>>
type Item = { id: string; externalId?: string | null; input: unknown; groundTruth?: unknown; metadata?: unknown }

async function allItems(dataset: Dataset) {
  const items: Item[] = []
  for (let page = 0; ; page++) {
    const listed = await dataset.listItems({ page, perPage: 100 })
    const batch = Array.isArray(listed) ? listed : listed.items
    items.push(...batch)
    if (Array.isArray(listed) || batch.length < 100) return items
  }
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

/** A dataset equal to these cases: new ones added, changed ones updated, removed ones deleted (each a new version). */
export async function syncDataset<I, G>(name: string, description: string, cases: EvalCase<I, G>[]) {
  const { datasets } = getMastra()
  const { datasets: found } = await datasets.list({ filters: { name } })
  const dataset = found[0] ? await datasets.get({ id: found[0].id }) : await datasets.create({ name, description })
  const items = await allItems(dataset)
  const byCase = new Map(items.map((i) => [i.externalId ?? '', i]))
  const added = cases.filter((c) => !byCase.has(c.id))
  if (added.length) {
    await dataset.addItems({
      items: added.map((c) => ({ externalId: c.id, input: c.input, groundTruth: c.groundTruth, metadata: c.metadata })),
    })
  }
  for (const c of cases) {
    const item = byCase.get(c.id)
    if (
      item &&
      !(same(item.input, c.input) && same(item.groundTruth, c.groundTruth) && same(item.metadata, c.metadata))
    )
      await dataset.updateItem({ itemId: item.id, input: c.input, groundTruth: c.groundTruth, metadata: c.metadata })
  }
  const gone = items.filter((i) => !cases.some((c) => c.id === i.externalId)).map((i) => i.id)
  if (gone.length) await dataset.deleteItems({ itemIds: gone })
  return dataset
}

export type Bound = { min?: number; max?: number }

export type ExperimentResult<O = unknown> = {
  experimentId: string
  verdict: 'passed' | 'scored' | 'failed'
  averages: Record<string, number>
  failedCases: string[]
  /** Every case with its output and scores, for an eval's own report. */
  results: {
    case: string
    output: O | null
    error?: string
    groundTruth: unknown
    metadata: Record<string, unknown>
    scores: Record<string, number | null>
  }[]
}

type Run<I, O, G> =
  | { task: (item: { input: I; groundTruth?: G; metadata?: Record<string, unknown> }) => Promise<O>; target?: never }
  /** A workflow or agent registered on the Mastra instance, run with each case's input. */
  | { target: { type: 'workflow' | 'agent'; id: string }; task?: never }

/**
 * Runs the dataset through `task` (or `target`) and the scorers as a Mastra experiment, prints each case that missed, and applies
 * Mastra's verdict: `failed` when a gate missed 1 on some case, `scored` when only a threshold was missed, else
 * `passed`. Also kept in data/evals/history.jsonl (cases passing every gate and threshold), as the other evals are.
 */
export async function runExperiment<I, O, G>(
  opts: Run<I, O, G> & {
    eval: string
    label: string
    dataset: Dataset
    scorers: Extract<NonNullable<Parameters<Dataset['startExperiment']>[0]['scorers']>, unknown[]>
    /** Scorer ids that must score 1 on every case. */
    gates?: string[]
    /** Bounds on a scorer's per-case score and average. */
    thresholds?: Record<string, Bound>
    maxConcurrency?: number
    /** Retries per case when it fails (a provider error), 0 by default. */
    maxRetries?: number
    /** One line about a case's output, printed when it misses. */
    describe?: (output: O) => string
    /** Print each case that missed (default); off when the eval prints its own report. */
    printMisses?: boolean
  },
): Promise<ExperimentResult<O>> {
  const items = await allItems(opts.dataset)
  const caseOf = new Map(items.map((i) => [i.id, i.externalId ?? i.id]))
  const { task, target } = opts
  const summary = await opts.dataset.startExperiment<I, O, G>({
    name: opts.label,
    ...(target
      ? { targetType: target.type, targetId: target.id }
      : { task: ({ input, groundTruth, metadata }) => task({ input, groundTruth, metadata }) }),
    scorers: opts.scorers,
    maxConcurrency: opts.maxConcurrency ?? 3,
    maxRetries: opts.maxRetries ?? 0,
  })
  const gates = new Set(opts.gates ?? [])
  const bounds = opts.thresholds ?? {}
  const within = (b: Bound | undefined, v: number) =>
    (b?.min === undefined || v >= b.min) && (b?.max === undefined || v <= b.max)
  const sums: Record<string, { total: number; n: number }> = {}
  const failedCases: string[] = []
  let gateMissed = false
  for (const r of summary.results) {
    const misses: string[] = []
    if (r.error) misses.push(`error: ${r.error.message}`)
    for (const s of r.scores) {
      if (s.score === null) {
        if (s.error) misses.push(`${s.scorerId} failed: ${s.error}`)
        continue
      }
      const sum = sums[s.scorerId] ?? { total: 0, n: 0 }
      sums[s.scorerId] = { total: sum.total + s.score, n: sum.n + 1 }
      if (gates.has(s.scorerId) && s.score < 1) {
        gateMissed = true
        misses.push(`gate ${s.scorerId} = ${s.score}${s.reason ? ` (${s.reason})` : ''}`)
      } else if (!within(bounds[s.scorerId], s.score)) misses.push(`${s.scorerId} = ${s.score.toFixed(2)}`)
    }
    const name = caseOf.get(r.itemId) ?? r.itemId
    if (misses.length) {
      failedCases.push(name)
      const said = opts.describe && r.output !== null ? ` · ${opts.describe(r.output as O)}` : ''
      if (opts.printMisses !== false) console.log(`FAIL  ${name}: ${misses.join('; ')}${said}`)
    }
  }
  const averages = Object.fromEntries(Object.entries(sums).map(([id, s]) => [id, s.total / s.n]))
  const thresholdMissed = Object.entries(bounds).some(
    ([id, b]) => averages[id] !== undefined && !within(b, averages[id]),
  )
  const verdict = gateMissed || summary.failedCount > 0 ? 'failed' : thresholdMissed ? 'scored' : 'passed'
  const passed = summary.results.length - failedCases.length
  console.log(
    `\n${opts.eval} (${opts.label}): ${verdict} · ${passed}/${summary.results.length} cases · ${Object.entries(averages)
      .map(([id, v]) => `${id} ${v.toFixed(2)}`)
      .join(' · ')} · experiment ${summary.experimentId}`,
  )
  recordEval(opts.eval, opts.label, passed, summary.results.length)
  const results = summary.results.map((r) => ({
    case: caseOf.get(r.itemId) ?? r.itemId,
    output: r.error ? null : (r.output as O | null),
    ...(r.error ? { error: r.error.message } : {}),
    groundTruth: r.groundTruth,
    metadata: (r.metadata ?? {}) as Record<string, unknown>,
    scores: Object.fromEntries(r.scores.map((s) => [s.scorerId, s.score])),
  }))
  return { experimentId: summary.experimentId, verdict, averages, failedCases, results }
}
