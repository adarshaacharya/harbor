/**
 * Eval of the quick checks (needs a reply? needs a person? worth remembering? what about?): TypeSafe's Jev
 * against the shop's chat model, on the labelled chats in cases.jsonl. Runs as Mastra dataset experiments, so
 * every run is kept in Postgres with its scores.
 *
 *   pnpm --filter @omni/ai eval:triage            both models
 *   pnpm --filter @omni/ai eval:triage jev        only Jev
 */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { createScorer } from '@mastra/core/evals'
import { getAiSettings, getDb, inShop, sql } from '@omni/db'
import { getMastra } from '../../src/index.ts'
import type { TriageInput, TriageIntent, TriageResult } from '../../src/triage/questions.ts'

type Case = {
  id: string
  lang: string
  chat: ['customer' | 'shop', string][]
  reply: boolean
  person: boolean
  remember: boolean
  intent: TriageIntent
}
type Truth = Pick<Case, 'reply' | 'person' | 'remember' | 'intent'>
type Row = { id: string; lang: string; truth: Truth; out: TriageResult | null; error?: string }

const here = dirname(new URL(import.meta.url).pathname)
const raw = readFileSync(join(here, 'cases.jsonl'), 'utf8')
const cases: Case[] = raw
  .split('\n')
  .filter((l) => l.trim())
  .map((l) => JSON.parse(l))
const hash = createHash('sha256').update(raw).digest('hex').slice(0, 12)
const only = process.argv[2]

// A yes/no answer counts as yes from 0.5, the way the app would read it without tuning.
const yes = (p: number) => p >= 0.5
const outOf = (output: unknown) => ((output as { result?: TriageResult })?.result ?? output) as TriageResult
const fieldScorer = (id: string, check: (out: TriageResult, truth: Truth) => boolean) =>
  createScorer({ id, description: `Quick checks: ${id}` }).generateScore(({ run }) =>
    check(outOf(run.output), run.groundTruth as Truth) ? 1 : 0,
  )
const scorers = [
  fieldScorer('triage-needs-reply', (o, t) => yes(o.needsReply) === t.reply),
  fieldScorer('triage-handover', (o, t) => yes(o.handover) === t.person),
  fieldScorer('triage-memorable', (o, t) => yes(o.memorable) === t.remember),
  fieldScorer('triage-intent', (o, t) => o.intent === t.intent),
  // The costly mistake: staying silent when the customer needed an answer.
  fieldScorer('triage-no-missed-reply', (o, t) => !(t.reply && !yes(o.needsReply))),
]

/** The dataset in Mastra, refreshed when cases.jsonl changes (each refresh is a new dataset version). */
async function syncDataset() {
  const mastra = getMastra()
  const { datasets } = await mastra.datasets.list({ filters: { name: 'triage-checks' } })
  const found = datasets.find((d) => d.name === 'triage-checks')
  const dataset = found
    ? await mastra.datasets.get({ id: found.id })
    : await mastra.datasets.create({ name: 'triage-checks', description: 'Quick checks on customer messages' })
  if ((found?.metadata as { hash?: string } | undefined)?.hash === hash) return dataset
  for (;;) {
    const page = await dataset.listItems({ page: 0, perPage: 100 })
    const items = Array.isArray(page) ? page : page.items
    if (!items.length) break
    await dataset.deleteItems({ itemIds: items.map((i: { id: string }) => i.id) })
  }
  await dataset.addItems({
    items: cases.map((c) => ({
      input: { messages: c.chat.map(([from, text]) => ({ from, text })) } satisfies TriageInput,
      groundTruth: { reply: c.reply, person: c.person, remember: c.remember, intent: c.intent } satisfies Truth,
      metadata: { caseId: c.id, lang: c.lang },
    })),
  })
  await dataset.update({ metadata: { hash } })
  return dataset
}

async function experiment(dataset: Awaited<ReturnType<typeof syncDataset>>, targetId: string, concurrency: number) {
  const rows: Row[] = []
  const started = Date.now()
  const summary = await dataset.startExperiment({
    name: `${targetId} · cases ${hash}`,
    targetType: 'workflow',
    targetId,
    scorers,
    maxConcurrency: concurrency,
    maxRetries: 2,
    afterEach: async ({ result }) => {
      const meta = result.metadata as { caseId: string; lang: string }
      rows.push({
        id: meta.caseId,
        lang: meta.lang,
        truth: result.groundTruth as Truth,
        out: result.error ? null : outOf(result.output),
        error: result.error?.message,
      })
    },
  })
  return { summary, rows, wallMs: Date.now() - started }
}

const pct = (n: number, d: number) => (d ? `${((n / d) * 100).toFixed(1)}%` : '—')

/** Dollars per token from the chat models' bundled price list (input, output). */
function listPrice(provider: string, model: string) {
  const require = createRequire(import.meta.url)
  const file = join(dirname(require.resolve('@mastra/observability/package.json')), 'dist/metrics/pricing-data.jsonl')
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (!line.includes(`"m":"${model}"`) || !line.includes(`"p":"${provider}"`)) continue
    const rate = JSON.parse(line).s.d.t[0].r
    return { input: rate.it?.c ?? 0, output: rate.ot?.c ?? 0 }
  }
  return null
}

function report(name: string, rows: Row[], wallMs: number, price: { input: number; output: number } | null) {
  const ok = rows.filter((r) => r.out) as (Row & { out: TriageResult })[]
  const fields = [
    ['Needs a reply', (r: Row & { out: TriageResult }) => yes(r.out.needsReply) === r.truth.reply],
    ['Needs a person', (r: Row & { out: TriageResult }) => yes(r.out.handover) === r.truth.person],
    ['Worth remembering', (r: Row & { out: TriageResult }) => yes(r.out.memorable) === r.truth.remember],
    ['Topic', (r: Row & { out: TriageResult }) => r.out.intent === r.truth.intent],
  ] as const
  const missed = ok.filter((r) => r.truth.reply && !yes(r.out.needsReply))
  const tokensIn = ok.reduce((n, r) => n + r.out.inputTokens, 0)
  const tokensOut = ok.reduce((n, r) => n + r.out.outputTokens, 0)
  const cost = price ? tokensIn * price.input + tokensOut * price.output : null
  console.log(`\n## ${name}\n`)
  console.log(
    `${ok.length}/${rows.length} cases answered${rows.length - ok.length ? ` (${rows.length - ok.length} failed)` : ''}`,
  )
  for (const [label, check] of fields) {
    console.log(`- ${label.padEnd(18)} ${pct(ok.filter(check).length, ok.length)}`)
  }
  console.log(`- Missed replies     ${missed.length}${missed.length ? ` (${missed.map((r) => r.id).join(', ')})` : ''}`)
  console.log(
    `- Cost               ${cost === null ? `${tokensIn} in / ${tokensOut} out tokens` : `$${cost.toFixed(5)} for ${ok.length} chats ($${(cost / ok.length).toFixed(7)} each)`}`,
  )
  const ms = ok.map((r) => r.out.ms).sort((a, b) => a - b)
  console.log(
    `- Speed              median ${ms[Math.floor(ms.length / 2)] ?? 0} ms, slowest ${ms.at(-1) ?? 0} ms, all in ${(wallMs / 1000).toFixed(1)} s`,
  )

  console.log('\nBy language (reply / person / remember / topic):')
  const langs = [...new Set(rows.map((r) => r.lang))]
  for (const lang of langs) {
    const set = ok.filter((r) => r.lang === lang)
    console.log(
      `  ${lang.padEnd(8)} ${fields.map(([, check]) => pct(set.filter(check).length, set.length).padStart(6)).join(' ')}  (${set.length})`,
    )
  }
  const wrong = ok.filter((r) => fields.some(([, check]) => !check(r)))
  if (wrong.length) {
    console.log('\nWrong answers:')
    for (const r of wrong) {
      const bad = fields.filter(([, check]) => !check(r)).map(([label]) => label)
      const o = r.out
      console.log(
        `  ${r.id.padEnd(7)} ${bad.join(', ')} · got reply ${o.needsReply.toFixed(2)} person ${o.handover.toFixed(2)} remember ${o.memorable.toFixed(2)} topic ${o.intent} · want ${JSON.stringify(r.truth)}`,
      )
    }
  }
  for (const r of rows.filter((r) => r.error)) console.log(`  failed ${r.id}: ${r.error}`)
}

/** For Jev: the reply cut-off that misses no reply, and how many "no reply needed" messages it still catches. */
function thresholds(rows: Row[]) {
  const ok = rows.filter((r) => r.out) as (Row & { out: TriageResult })[]
  const lowestNeeded = Math.min(...ok.filter((r) => r.truth.reply).map((r) => r.out.needsReply))
  const quiet = ok.filter((r) => !r.truth.reply)
  console.log('\nReply cut-off (skip the reply only below it):')
  for (const t of [0.15, 0.25, 0.35, 0.5]) {
    const missed = ok.filter((r) => r.truth.reply && r.out.needsReply < t).length
    const skipped = quiet.filter((r) => r.out.needsReply < t).length
    console.log(
      `  below ${t.toFixed(2)}: misses ${missed} needed replies, skips ${skipped}/${quiet.length} that need none`,
    )
  }
  console.log(`  lowest score of a message that needed a reply: ${lowestNeeded.toFixed(3)}`)
}

const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(
  sql`select shop_id as id from ai_settings where model is not null and api_key_encrypted is not null order by checks_key_encrypted is null limit 1`,
)
const shop = shops[0]
if (!shop) throw new Error('No shop has a chat model set up (Settings → AI model)')

await inShop(shop.id, async () => {
  const dataset = await syncDataset()
  console.log(`# Quick checks eval · ${cases.length} cases · cases ${hash}`)
  if (!only || only === 'jev') {
    const jev = await experiment(dataset, 'triage-jev', 16)
    report('Jev (TypeSafe)', jev.rows, jev.wallMs, { input: 0.042 / 1e6, output: 0 })
    thresholds(jev.rows)
  }
  if (!only || only === 'chat') {
    const settings = await getAiSettings(db)
    const chat = await experiment(dataset, 'triage-chat-model', 8)
    report(
      `Chat model (${settings.provider}/${settings.model})`,
      chat.rows,
      chat.wallMs,
      settings.provider && settings.model ? listPrice(settings.provider, settings.model) : null,
    )
  }
})
process.exit(0)
