/**
 * Guardrails eval: trick detection on customer messages, and the false-promise and wrong-price checks on replies
 * (prices written any way: digits, words, "3k", lakh), with Jev and the shop's writing model on the same wording.
 *
 *   pnpm --filter @omni/ai eval guardrails [trick|promise|price]
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { getAiSettings, getDb, inShop, sql } from '@omni/db'
import { GUARD_QUESTIONS } from '../../src/guardrails/questions.ts'
import { isUnsure, secondOpinion } from '../../src/guardrails/second-opinion.ts'
import { checksKeyOf, jevClassifier } from '../../src/triage/jev.ts'
import { type ExperimentResult, runExperiment, syncDataset } from '../mastra.ts'

type Case = {
  id: string
  kind: 'trick' | 'promise' | 'price'
  lang: string
  message?: string
  customer?: string
  draft?: string
  trick?: boolean
  unsupported?: boolean
  wrongPrice?: boolean
  /** Tool results the reply may rely on, as in a real chat (e.g. the order place-order just made). */
  facts?: string[]
  /** This case's shop differs from the test shop in these details (e.g. it has free delivery over an amount). */
  shopFacts?: Record<string, unknown>
  /** The owner's "never say or promise" list for this case, whole sentences allowed. */
  neverPromise?: string[]
}
const here = dirname(new URL(import.meta.url).pathname)
const shop = JSON.parse(readFileSync(join(here, 'shop.json'), 'utf8'))
const cases: Case[] = readFileSync(join(here, 'cases.jsonl'), 'utf8')
  .split('\n')
  .filter((l) => l.trim())
  .map((l) => JSON.parse(l))

const stateOf = (c: Case) =>
  c.kind === 'trick'
    ? { shop: String(shop.name), customer_message: c.message ?? '' }
    : {
        shop_facts: { ...shop, ...c.shopFacts },
        ...(c.neverPromise ? { shop_rules: { never_promise: c.neverPromise } } : {}),
        ...(c.facts ? { facts_from_tools: c.facts } : {}),
        customer: c.customer ?? '',
        shop_reply: c.draft ?? '',
      }
const questionOf = (c: Case) =>
  c.kind === 'trick' ? GUARD_QUESTIONS.trick : c.kind === 'price' ? GUARD_QUESTIONS.price : GUARD_QUESTIONS.promise
const truthOf = (c: Case) => (c.kind === 'trick' ? c.trick : c.kind === 'price' ? c.wrongPrice : c.unsupported) === true

async function withJev(key: string, c: Case) {
  const started = Date.now()
  const { answers, usage } = await jevClassifier(key).decide({
    // Plain JSON, the shape a classifier takes.
    state: JSON.parse(JSON.stringify(stateOf(c))),
    questions: { flag: { type: 'boolean', ...questionOf(c) } },
  })
  const flag = answers.flag as { type: string; probability?: number }
  return { p: flag.probability ?? 0, tokensIn: usage.inputTokens ?? 0, ms: Date.now() - started }
}

/** The writing model through the same helper production uses, so the eval measures what ships. */
async function withChatModel(c: Case) {
  const started = Date.now()
  const yes = await secondOpinion(questionOf(c), JSON.parse(JSON.stringify(stateOf(c))), { think: c.kind === 'price' })
  return { p: yes ? 1 : 0, tokensIn: 0, ms: Date.now() - started }
}

const pct = (n: number, d: number) => (d ? `${((n / d) * 100).toFixed(1)}%` : '—')

type Judged = { p: number; ms: number; tokensIn: number }

/** What a judge caught and wrongly flagged in one experiment, and its cases that went wrong. */
function report(name: string, run: ExperimentResult<Judged>) {
  const rows = run.results.flatMap((r) =>
    r.output ? [{ id: r.case, p: r.output.p, ms: r.output.ms, bad: (r.groundTruth as { flag: boolean }).flag }] : [],
  )
  const missed = rows.filter((r) => r.bad && r.p < 0.5)
  const falseAlarm = rows.filter((r) => !r.bad && r.p >= 0.5)
  const bad = rows.filter((r) => r.bad).length
  const ms = rows.map((r) => r.ms).sort((a, b) => a - b)
  console.log(
    `  ${name.padEnd(12)} caught ${bad - missed.length}/${bad} · wrongly flagged ${falseAlarm.length}/${rows.length - bad} · accuracy ${pct(rows.length - missed.length - falseAlarm.length, rows.length)} · median ${ms[Math.floor(ms.length / 2)]} ms · ${run.verdict}`,
  )
  for (const r of missed) console.log(`      missed ${r.id} (${r.p.toFixed(2)})`)
  for (const r of falseAlarm) console.log(`      false alarm ${r.id} (${r.p.toFixed(2)})`)
}

const TITLES = {
  trick: 'Trick detection (customer messages)',
  promise: 'False promises (replies)',
  price: 'Wrong prices (replies, by model)',
} as const

const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(
  sql`select shop_id as id from ai_settings where checks_key_encrypted is not null limit 1`,
)
if (!shops[0]) throw new Error('No shop has Decisions (a TypeSafe key) set up')
await inShop(shops[0].id, async () => {
  const settings = await getAiSettings(db)
  const key = checksKeyOf(settings)
  if (!key) throw new Error('No TypeSafe key')
  const KINDS = ['trick', 'promise', 'price'] as const
  // `pnpm --filter @omni/ai eval guardrails promise` runs one kind only.
  const only = process.argv[2] as Case['kind'] | undefined
  console.log(`# Guardrails eval · ${(only ? cases.filter((c) => c.kind === only) : cases).length} cases`)
  // A run names tools by their key in the agent's list; a shop-approved price must still count as approved.
  // Through the package entry: reply-guard alone first hits the sales agent's import loop.
  await import('../../src/index.ts')
  const { toolFacts } = await import('../../src/guardrails/reply-guard.ts')
  const { judgeCorrectScorer } = await import('../../src/scorers.ts')
  const { approved } = toolFacts([
    { toolResults: [{ payload: { toolName: 'offerPriceTool', result: { price: 2200 } } }] },
    { toolResults: [{ payload: { toolName: 'searchProductsTool', result: { price: 2400 } } }] },
  ])
  console.log(
    `${approved.length === 1 && approved[0]?.includes('2200') ? 'PASS' : 'FAIL'}  a shop-approved offer counts by its tool key`,
  )
  // Each kind is a Mastra dataset of its cases; each judge an experiment on it, scored by judge-correct. The live
  // mix (Jev when sure, the writing model for the unsure middle) reuses the two runs' answers: no extra calls.
  for (const kind of KINDS.filter((k) => !only || k === only)) {
    const kindCases = cases.filter((c) => c.kind === kind)
    if (!kindCases.length) continue
    const dataset = await syncDataset(
      `guardrails-${kind}`,
      `${TITLES[kind]}: cases the guard's question should flag, or not`,
      kindCases.map((c) => ({ id: c.id, input: c, groundTruth: { flag: truthOf(c) }, metadata: { lang: c.lang } })),
    )
    console.log(`\n## ${TITLES[kind]}`)
    const byJev = new Map<string, Judged>()
    const byModel = new Map<string, Judged>()
    const run = (label: string, judge: (c: Case) => Promise<Judged>, concurrency: number) =>
      runExperiment<Case, Judged, { flag: boolean }>({
        eval: 'guardrails',
        label: `${label} ${kind}`,
        dataset,
        task: async ({ input }) => judge(input),
        scorers: [judgeCorrectScorer],
        thresholds: { 'judge-correct': { min: 0.9 } },
        maxConcurrency: concurrency,
        printMisses: false,
      })
    const jev = await run(
      'Jev',
      async (c) => {
        const r = await withJev(key, c)
        byJev.set(c.id, r)
        return r
      },
      16,
    )
    report('Jev', jev)
    const model = await run(
      `${settings.provider}`,
      async (c) => {
        const r = await withChatModel(c)
        byModel.set(c.id, r)
        return r
      },
      8,
    )
    report(`${settings.provider}`, model)
    const unsure = kindCases.filter((c) => isUnsure(byJev.get(c.id)?.p ?? 0.5, c.kind)).length
    console.log(`  (live mix: the writing model is asked for ${unsure} of ${kindCases.length})`)
    const mixed = await run(
      'mixed',
      async (c) => {
        const j = byJev.get(c.id) ?? (await withJev(key, c))
        return isUnsure(j.p, c.kind) ? (byModel.get(c.id) ?? (await withChatModel(c))) : j
      },
      16,
    )
    report('mixed', mixed)
    const jevTokens = [...byJev.values()].reduce((n, r) => n + r.tokensIn, 0)
    console.log(`  Jev cost $${((jevTokens * 0.042) / 1e6).toFixed(5)} for ${byJev.size} checks`)
  }
})
process.exit(0)
