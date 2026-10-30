/**
 * Runs the AI evals one after another and shows each score next to the last run's, so a change to prompts or
 * AI behaviour shows whether it got better or worse. Full output goes to data/evals/logs/.
 *
 *   pnpm --filter @omni/ai eval                    all of them
 *   pnpm --filter @omni/ai eval quality policies   only these
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { EVAL_DIR, type EvalResult, HISTORY, RESULT_PREFIX } from './lib.ts'

/** Cheapest and quickest first. `triage` and `guardrails` compare models, so they take longest. */
const EVALS = [
  'quality',
  'orders',
  'payments',
  'learning',
  'connectors',
  'catalog',
  'policies',
  'shop-data',
  'sandbox',
  'photos',
  'guardrails',
  'triage',
]

const picked = process.argv.slice(2)
const unknown = picked.filter((name) => !EVALS.includes(name))
if (unknown.length) throw new Error(`Unknown eval: ${unknown.join(', ')}. Choose from ${EVALS.join(', ')}`)
const toRun = picked.length ? picked : EVALS

const key = (r: Pick<EvalResult, 'eval' | 'label'>) => `${r.eval} · ${r.label}`
const previous = new Map<string, EvalResult>()
if (existsSync(HISTORY)) {
  for (const line of readFileSync(HISTORY, 'utf8').split('\n')) {
    if (line.trim()) {
      const r = JSON.parse(line) as EvalResult
      previous.set(key(r), r)
    }
  }
}

const logs = `${EVAL_DIR}logs/`
mkdirSync(logs, { recursive: true })
const stamp = new Date().toISOString().replace(/[:.]/g, '-')

function run(name: string) {
  return new Promise<{ code: number; results: EvalResult[]; ms: number }>((resolve) => {
    const started = Date.now()
    let output = ''
    const child = spawn('npx', ['tsx', '--env-file-if-exists=../../.env', `evals/${name}/run.ts`], {
      cwd: new URL('..', import.meta.url),
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    child.stdout.on('data', (chunk) => {
      output += chunk
    })
    child.stderr.on('data', (chunk) => {
      output += chunk
    })
    child.on('close', (code) => {
      writeFileSync(`${logs}${stamp}-${name}.log`, output)
      const results = output
        .split('\n')
        .filter((l) => l.startsWith(RESULT_PREFIX))
        .map((l) => JSON.parse(l.slice(RESULT_PREFIX.length)) as EvalResult)
      resolve({ code: code ?? 1, results, ms: Date.now() - started })
    })
  })
}

const pct = (r: { passed: number; total: number }) => (r.total ? Math.round((100 * r.passed) / r.total) : 0)
let worse = 0
for (const name of toRun) {
  process.stdout.write(`${name.padEnd(11)} running…`)
  const { code, results, ms } = await run(name)
  process.stdout.write(
    `\r${name.padEnd(11)} ${(ms / 1000).toFixed(0)} s${results.length ? '' : `  (no result, exit ${code}; see the log)`}\n`,
  )
  for (const r of results) {
    const before = previous.get(key(r))
    const change = before ? pct(r) - pct(before) : null
    if (change !== null && change < 0) worse++
    console.log(
      `  ${r.label.padEnd(34)} ${`${r.passed}/${r.total}`.padStart(7)}  ${String(pct(r)).padStart(3)}%${
        change === null
          ? '  (first run)'
          : change === 0
            ? ''
            : `  ${change > 0 ? '▲' : '▼'} ${Math.abs(change)} pts from ${before?.passed}/${before?.total}`
      }`,
    )
  }
}
console.log(`\nLogs in ${logs}${worse ? `\n${worse} score(s) went down since the last run.` : ''}`)
process.exit(worse ? 1 : 0)
