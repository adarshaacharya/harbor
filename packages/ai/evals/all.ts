/**
 * Runs AI evals one after another and shows each one's verdict. The runs are kept by Mastra: compare them in Studio
 * (`pnpm studio`). Full output goes to data/evals/logs/ (and to the screen when only one eval runs). Plain tests of
 * our own code are `pnpm --filter @harbor/ai test`.
 *
 *   pnpm --filter @harbor/ai eval                    the main ones (EVALS below)
 *   pnpm --filter @harbor/ai eval quality policies   only these: any folder in evals/ with a run.ts
 *   pnpm --filter @harbor/ai eval triage jev         words after an eval's name go to that eval
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { EVAL_DIR, EXPERIMENT_PREFIX } from './lib.ts'

/** Cheapest and quickest first. `triage` and `guardrails` compare models, so they take longest. */
const EVALS = [
  'quality',
  'orders',
  'payments',
  'learning',
  'connectors',
  'sales-replies',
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

const logs = `${EVAL_DIR}logs/`
mkdirSync(logs, { recursive: true })
const stamp = new Date().toISOString().replace(/[:.]/g, '-')

function run(name: string, args: string[]) {
  return new Promise<{ code: number; experiments: string[]; ms: number }>((resolve) => {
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
      const experiments = output
        .split('\n')
        .filter((l) => l.startsWith(EXPERIMENT_PREFIX))
        .map((l) => l.slice(EXPERIMENT_PREFIX.length))
      resolve({ code: code ?? 1, experiments, ms: Date.now() - started })
    })
  })
}

let failed = 0
for (const { name, args } of toRun) {
  if (!live) process.stdout.write(`${name.padEnd(11)} running…`)
  const { code, experiments, ms } = await run(name, args)
  process.stdout.write(
    `${live ? '\n' : '\r'}${name.padEnd(11)} ${(ms / 1000).toFixed(0)} s${experiments.length ? '' : `  (no result, exit ${code}; see the log)`}\n`,
  )
  for (const line of experiments) console.log(`  ${line}`)
  if (!experiments.length || experiments.some((line) => /: failed\b/.test(line))) failed++
}
console.log(`\nLogs in ${logs}${failed ? `\n${failed} eval(s) failed or gave no result.` : ''}`)
process.exit(failed ? 1 : 0)
