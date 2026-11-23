/**
 * Our evals on Mastra's eval pipeline (docs/mastra-adoption.md, "Evals"):
 *
 * - the cases are a Mastra **dataset**, kept the same as the cases in code: every change is a new dataset version,
 *   so an older run can be repeated exactly;
 * - each run is an **experiment**: every case goes through the task, then the scorers, and the results are stored,
 *   to compare runs (in Studio, or `compareExperiments`);
 * - the verdict is ours: Mastra keeps gates and verdicts for `runEvals`, and for experiments says to check each
 *   case's score yourself. A gate must score 1 on every case; a threshold bounds a scorer's per-case score and its
 *   average. A case passes when it meets every gate and bound.
 *
 * Runs are compared in Studio (`pnpm studio`), not in a log of our own. The target is a registered agent, workflow
 * or scorer when it can be (then the run can be repeated from Studio or `mastra api experiment run`), else an
 * inline task.
 */
import { getMastra } from '../src/index.ts'
import { EXPERIMENT_PREFIX } from './lib.ts'

export type EvalCase<I, G = unknown> = {
  /** Stable id: the dataset item's external id, so an edited case updates in place. */
  id: string
  input: I
  groundTruth?: G
  metadata?: Record<string, unknown>
  /** What the target reads from request context for this case (who is asking), as the app would set it. */
  requestContext?: Record<string, unknown>
}

type Dataset = Awaited<ReturnType<ReturnType<typeof getMastra>['datasets']['get']>>
type Item = {
  id: string
  externalId?: string | null
  input: unknown
  groundTruth?: unknown
  metadata?: unknown
  requestContext?: unknown
}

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
const fields = <I, G>(c: EvalCase<I, G>) => ({
  input: c.input,
  groundTruth: c.groundTruth,
  metadata: c.metadata,
  ...(c.requestContext ? { requestContext: c.requestContext } : {}),
})

/**
 * A dataset's settings: what Studio's Run Experiment starts with (its target and scorers), and the shape of its
 * cases (Zod schemas: Mastra rejects a case that doesn't fit, and Studio shows the shape).
 */
export type DatasetDefaults = {
  targetType?: 'agent' | 'workflow' | 'scorer'
  targetIds?: string[]
  scorerIds?: string[]
  inputSchema?: unknown
  groundTruthSchema?: unknown
}

/**
 * A dataset equal to these cases: new ones added, changed ones updated, removed ones deleted (each a new version).
 * Mastra's `externalId` only makes adding idempotent, so the update and delete are ours.
 */
/** The case an item is for: its external id, without the suffix a case that came back gets. */
const caseOf = (externalId: string | null | undefined) => (externalId ?? '').replace(/#\d+$/, '')

export async function syncDataset<I, G>(
  name: string,
  description: string,
  cases: EvalCase<I, G>[],
  defaults?: DatasetDefaults,
) {
  const { datasets } = getMastra()
  const { datasets: found } = await datasets.list({ filters: { name } })
  const dataset = found[0]
    ? await datasets.get({ id: found[0].id })
    : await datasets.create({ name, description, ...defaults })
  if (found[0] && defaults) await dataset.update({ description, ...defaults })
  const items = await allItems(dataset)
  const byCase = new Map(items.map((i) => [caseOf(i.externalId), i]))
  const added = cases.filter((c) => !byCase.has(c.id))
  if (added.length) {
    try {
      await dataset.addItems({ items: added.map((c) => ({ externalId: c.id, ...fields(c) })) })
    } catch (err) {
      // A case that was removed and is back: Mastra keeps an id for good once used, so it comes back under a new one.
      const conflicts = (err as { conflicts?: { externalId: string; reason: string }[] }).conflicts ?? []
      if (!conflicts.length || conflicts.some((c) => c.reason !== 'deleted')) throw err
      const back = new Set(conflicts.map((c) => c.externalId))
      await dataset.addItems({
        items: added.map((c) => ({ externalId: back.has(c.id) ? `${c.id}#${Date.now()}` : c.id, ...fields(c) })),
      })
    }
  }
  for (const c of cases) {
    const item = byCase.get(c.id)
    if (
      item &&
      !(
        same(item.input, c.input) &&
        same(item.groundTruth, c.groundTruth) &&
        same(item.metadata, c.metadata) &&
        same(item.requestContext, c.requestContext)
      )
    )
      await dataset.updateItem({ itemId: item.id, ...fields(c) })
  }
  const gone = items.filter((i) => !cases.some((c) => c.id === caseOf(i.externalId))).map((i) => i.id)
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

type Scorers = Extract<NonNullable<Parameters<Dataset['startExperiment']>[0]['scorers']>, unknown[]>

/** An experiment of only some cases: Mastra runs each on the target and scores it, the same as a full run. */
type Task = (item: { input: never; groundTruth?: never; metadata?: Record<string, unknown> }) => Promise<unknown>

/**
 * An experiment of only some cases, the same as a full run otherwise (Mastra's caller-driven experiment): a
 * registered target runs each through Mastra (`runExperimentItem`); an inline task runs here, its scorers too, and
 * the results go in with `submitExperimentResult`.
 */
async function someCases(
  dataset: Dataset,
  name: string,
  run: { target?: { type: 'workflow' | 'agent' | 'scorer'; id: string }; task?: Task },
  scorers: Scorers,
  items: Item[],
  cases: string[],
) {
  const scorerIds = scorers.map((s) => (typeof s === 'string' ? s : s.id))
  const { experimentId } = await dataset.createExperiment({
    name,
    ...(run.target ? { targetType: run.target.type, targetId: run.target.id, scorers: scorerIds } : {}),
  })
  const picked = items.filter((i) => cases.includes(caseOf(i.externalId)))
  if (picked.length < cases.length) {
    const known = new Set(items.map((i) => caseOf(i.externalId)))
    throw new Error(`Unknown case: ${cases.filter((c) => !known.has(c)).join(', ')}`)
  }
  const results = []
  for (const item of picked) {
    if (run.target) {
      const { result, scores } = await dataset.runExperimentItem({ experimentId, itemId: item.id })
      results.push({ ...result, metadata: result.metadata ?? undefined, scores })
      continue
    }
    const metadata = (item.metadata ?? undefined) as Record<string, unknown> | undefined
    let output: unknown = null
    let error: { message: string } | null = null
    try {
      output = await run.task?.({ input: item.input as never, groundTruth: item.groundTruth as never, metadata })
    } catch (err) {
      error = { message: err instanceof Error ? err.message : String(err) }
    }
    const scores = error
      ? []
      : await Promise.all(
          scorers.map(async (s) => {
            const scorer = typeof s === 'string' ? getMastra().getScorerById(s) : s
            try {
              const r = await scorer.run({ input: item.input, output, groundTruth: item.groundTruth } as never)
              return {
                scorerId: String(scorer.id),
                score: r.score as number | null,
                reason: typeof r.reason === 'string' ? r.reason : null,
                error: null,
              }
            } catch (err) {
              return { scorerId: String(scorer.id), score: null, reason: null, error: String(err) }
            }
          }),
        )
    await dataset.submitExperimentResult({
      experimentId,
      itemId: item.id,
      output,
      error,
      scores: scores.flatMap((x) =>
        x.score === null ? [] : [{ scorerId: x.scorerId, score: x.score, reason: x.reason ?? undefined }],
      ),
    })
    results.push({ itemId: item.id, output, error, groundTruth: item.groundTruth, metadata, scores })
  }
  await dataset.finalizeExperiment({ experimentId })
  return { experimentId, results, failedCount: results.filter((r) => r.error).length }
}

/**
 * An eval's own scorers, registered on the Mastra instance when they aren't yet: Mastra saves only registered
 * scorers' scores, and an eval's checks needn't be shop-wide (src/scorers.ts holds those).
 */
function registerScorers(scorers: Scorers) {
  const mastra = getMastra()
  for (const s of scorers) {
    if (typeof s === 'string') continue
    let known = false
    try {
      known = Boolean(mastra.getScorerById(s.id))
    } catch {
      // Not registered.
    }
    if (!known) mastra.addScorer(s)
  }
}

type Run<I, O, G> =
  | { task: (item: { input: I; groundTruth?: G; metadata?: Record<string, unknown> }) => Promise<O>; target?: never }
  /** A workflow or agent registered on the Mastra instance, run with each case's input. */
  | { target: { type: 'workflow' | 'agent' | 'scorer'; id: string }; task?: never }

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
    scorers: Scorers
    /** Scorer ids that must score 1 on every case. */
    gates?: string[]
    /** Bounds on a scorer's per-case score and average. */
    thresholds?: Record<string, Bound>
    maxConcurrency?: number
    /**
     * Only these cases (their ids), for a cheap check of a change: one experiment that runs just them (Mastra's
     * caller-driven experiment).
     */
    cases?: string[]
    /** Retries per case when it fails (a provider error), 0 by default. */
    maxRetries?: number
    /** One line about a case's output, printed when it misses. */
    describe?: (output: O) => string
    /** Print each case that missed (default); off when the eval prints its own report. */
    printMisses?: boolean
  },
): Promise<ExperimentResult<O>> {
  registerScorers(opts.scorers)
  const items = await allItems(opts.dataset)
  const caseOf = new Map(items.map((i) => [i.id, i.externalId ?? i.id]))
  const { task, target } = opts
  const summary = opts.cases?.length
    ? await someCases(
        opts.dataset,
        opts.label,
        { target, task: task as Task | undefined },
        opts.scorers,
        items,
        opts.cases,
      )
    : await opts.dataset.startExperiment<I, O, G>({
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
  // Written out before the eval's process exits, so its traces show in Studio.
  await getMastra().observability.flush()
  const averages = Object.fromEntries(Object.entries(sums).map(([id, s]) => [id, s.total / s.n]))
  const thresholdMissed = Object.entries(bounds).some(
    ([id, b]) => averages[id] !== undefined && !within(b, averages[id]),
  )
  const verdict = gateMissed || summary.failedCount > 0 ? 'failed' : thresholdMissed ? 'scored' : 'passed'
  const passed = summary.results.length - failedCases.length
  console.log(
    `\n${EXPERIMENT_PREFIX}${opts.eval} (${opts.label}): ${verdict} · ${passed}/${summary.results.length} cases · ${Object.entries(
      averages,
    )
      .map(([id, v]) => `${id} ${v.toFixed(2)}`)
      .join(' · ')} · experiment ${summary.experimentId}`,
  )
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
