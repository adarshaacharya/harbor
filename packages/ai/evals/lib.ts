import { execSync } from 'node:child_process'
import { appendFileSync, mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/**
 * What every eval reports at the end, the same way: how many cases passed for each thing it measured. The line
 * is printed for `pnpm eval` to collect, and kept in data/evals/history.jsonl (local, not in git) so each run
 * can be compared with the last one.
 */
export const EVAL_DIR = fileURLToPath(new URL('../../../data/evals/', import.meta.url))
export const HISTORY = `${EVAL_DIR}history.jsonl`
export const RESULT_PREFIX = 'EVAL_RESULT '
/** Evals on Mastra print their experiment's verdict after this, for `pnpm eval`; Studio keeps and compares runs. */
export const EXPERIMENT_PREFIX = 'EXPERIMENT '

export type EvalResult = { eval: string; label: string; passed: number; total: number; at: string; commit: string }

const commit = (() => {
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim()
  } catch {
    return ''
  }
})()

export function recordEval(evalName: string, label: string, passed: number, total: number) {
  const result: EvalResult = { eval: evalName, label, passed, total, at: new Date().toISOString(), commit }
  mkdirSync(EVAL_DIR, { recursive: true })
  appendFileSync(HISTORY, `${JSON.stringify(result)}\n`)
  console.log(`${RESULT_PREFIX}${JSON.stringify(result)}`)
}
