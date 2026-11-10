import { createScorer } from '@mastra/core/evals'

/** What a case expects, by name: `checks` lists the checks that must hold; the rest are the values they compare to. */
export type NamedTruth = { checks: string[] } & Record<string, unknown>

type Check<O> = (output: O, truth: NamedTruth) => boolean

/**
 * For evals whose cases name what must hold of a task's output (`groundTruth.checks`): the share of those checks
 * that hold (1 = all), with the missed ones as the reason. The checks are code here; which ones a case needs, and the
 * values they compare to, are the case's data, so Studio shows what each case expects.
 */
export function namedChecksScorer<O>(id: string, description: string, checks: Record<string, Check<O>>) {
  const missed = (output: unknown, groundTruth: unknown) => {
    const truth = (groundTruth ?? { checks: [] }) as NamedTruth
    if (output === null || output === undefined) return truth.checks
    return truth.checks.filter((name) => {
      const check = checks[name]
      if (!check) throw new Error(`${id}: no check named ${name}`)
      return !check(output as O, truth)
    })
  }
  return createScorer({ id, description })
    .generateScore(({ run }) => {
      const wanted = ((run.groundTruth ?? { checks: [] }) as NamedTruth).checks.length
      return wanted ? 1 - missed(run.output, run.groundTruth).length / wanted : 1
    })
    .generateReason(({ run }) => {
      const misses = missed(run.output, run.groundTruth)
      return misses.length ? `Missed: ${misses.join(', ')}` : 'All right'
    })
}
