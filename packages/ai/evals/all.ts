/**
 * Runs AI evals one after another and shows each score next to the last run's, so a change to prompts or AI
 * behaviour shows whether it got better or worse. Full output goes to data/evals/logs/ (and to the screen when
 * only one eval runs).
 *
 *   pnpm --filter @omni/ai eval                    the main ones (EVALS below)
 *   pnpm --filter @omni/ai eval quality policies   only these: any folder in evals/ with a run.ts
 *   pnpm --filter @omni/ai eval triage jev         words after an eval's name go to that eval
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { EVAL_DIR, type EvalResult, EXPERIMENT_PREFIX, HISTORY, RESULT_PREFIX } from './lib.ts'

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

const here = new URL('.', import.meta.url).pathname
const all = readdirSync(here).filter((name) => existsSync(`${here}${name}/run.ts`))

/** `quality policies` → two evals; `triage jev` → triage, with `jev` passed to it. */
const toRun: { name: string; args: string[] }[] = []
for (const word of process.argv.slice(2)) {
  if (all.includes(word)) toRun.push({ name: word, args: [] })
  else if (toRun.length) toRun.at(-1)?.args.push(word)
  else throw new Error(`Unknown eval: ${word}. Choose from ${all.join(', ')}`)
}
if (!toRun.length) toRun.push(...EVALS.map((name) => ({ name, args: [] })))
const live = toRun.length === 1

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

function run(name: string, args: string[]) {
  return new Promise<{ code: number; results: EvalResult[]; experiments: string[]; ms: number }>((resolve) => {
    const started = Date.now()
    let output = ''
    const child = spawn('npx', ['tsx', '--env-file-if-exists=../../.env', `evals/${name}/run.ts`, ...args], {
      cwd: new URL('..', import.meta.url),
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    child.stdout.on('data', (chunk) => {
      output += chunk
      if (live) process.stdout.write(chunk)
    })
    child.stderr.on('data', (chunk) => {
      output += chunk
      if (live) process.stderr.write(chunk)
    })
    child.on('close', (code) => {
      writeFileSync(`${logs}${stamp}-${name}.log`, output)
      const results = output
        .split('\n')
        .filter((l) => l.startsWith(RESULT_PREFIX))
        .map((l) => JSON.parse(l.slice(RESULT_PREFIX.length)) as EvalResult)
      const experiments = output
        .split('\n')
        .filter((l) => l.startsWith(EXPERIMENT_PREFIX))
        .map((l) => l.slice(EXPERIMENT_PREFIX.length))
      resolve({ code: code ?? 1, results, experiments, ms: Date.now() - started })
    })
  })
}

const pct = (r: { passed: number; total: number }) => (r.total ? Math.round((100 * r.passed) / r.total) : 0)
let worse = 0
for (const { name, args } of toRun) {
  if (!live) process.stdout.write(`${name.padEnd(11)} running…`)
  const { code, results, experiments, ms } = await run(name, args)
  process.stdout.write(
    `${live ? '\n' : '\r'}${name.padEnd(11)} ${(ms / 1000).toFixed(0)} s${results.length || experiments.length ? '' : `  (no result, exit ${code}; see the log)`}\n`,
  )
  // Evals on Mastra: the verdict here, the runs side by side in Studio.
  for (const line of experiments) console.log(`  ${line}`)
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
