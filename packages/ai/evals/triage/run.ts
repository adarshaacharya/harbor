/**
 * Eval of the quick checks (needs a reply? needs a person? worth remembering? what about?): TypeSafe's Jev
 * against the shop's chat model, on the labelled chats in cases.jsonl. Runs as Mastra dataset experiments, so
 * every run is kept in Postgres with its scores.
 *
 *   pnpm --filter @omni/ai eval:triage            both models
 *   pnpm --filter @omni/ai eval:triage jev        only Jev
 *   pnpm --filter @omni/ai eval:triage decide     the live decisions on the shop's own model (no TypeSafe key)
 */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { createScorer } from '@mastra/core/evals'
import { getAiSettings, getDb, inShop, sql } from '@omni/db'
import type { BuyingIntent } from '@omni/shared'
import { getMastra } from '../../src/index.ts'
import { decideWithChatModel } from '../../src/triage/chat-model.ts'
import { checksKeyOf, decideWithJev, type JevRoute, jevAccessOf } from '../../src/triage/jev.ts'
import { labelWithJev } from '../../src/triage/labels.ts'
import type { TriageInput, TriageIntent, TriageResult } from '../../src/triage/questions.ts'
import { recordEval } from '../lib.ts'

type Case = {
  labels: string[]
  labelsMaybe?: string[]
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
  // The two that change what the customer gets: whether to reply, and whether a person takes over.
  recordEval(
    'triage',
    `${name} reply and person`,
    ok.filter((r) => yes(r.out.needsReply) === r.truth.reply && yes(r.out.handover) === r.truth.person).length,
    rows.length,
  )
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

/** Labels a typical shop might set up, with the descriptions Jev reads. */
const EVAL_LABELS = [
  { name: 'lead', description: 'Interested in a product, its price, size or stock, but has not ordered yet' },
  { name: 'order', description: 'Placing or confirming a new order, or changing one before it is delivered' },
  {
    name: 'delivery',
    description:
      'Asks where an order is or when it arrives, tracking, a late order, or delivery areas. Not a thank-you after it arrived',
  },
  { name: 'complaint', description: 'Unhappy: angry, sarcastic, insulting, or upset about a late or wrong order' },
  { name: 'refund', description: 'Wants their money back' },
  { name: 'exchange', description: 'Wants to swap something they bought for another size or color' },
  { name: 'payment', description: 'How to pay, payment methods, or a payment problem like being charged twice' },
  { name: 'spam', description: 'Advertising, a scam or a link unrelated to the shop' },
]

/** Auto-labels: per label, how often Jev adds it wrongly or misses it, at the cut-offs the app could use. */
async function labelsEval(key: string) {
  const started = Date.now()
  let tokens = 0
  const rows = await Promise.all(
    cases.map(async (c) => {
      const r = await labelWithJev({ messages: c.chat.map(([from, text]) => ({ from, text })) }, EVAL_LABELS, key)
      tokens += r.inputTokens
      return { c, chances: new Map(r.chances.map((x) => [x.name, x.chance])) }
    }),
  )
  console.log(`\n## Auto-labels with Jev · ${EVAL_LABELS.length} labels · ${cases.length} chats`)
  console.log(
    `Cost $${((tokens * 0.042) / 1e6).toFixed(5)} ($${((tokens * 0.042) / 1e6 / cases.length).toFixed(7)} per message) · ${((Date.now() - started) / 1000).toFixed(1)} s`,
  )
  for (const cut of [0.5, 0.7, 0.8, 0.9]) {
    let added = 0
    let wrong = 0
    let missed = 0
    let exact = 0
    for (const { c, chances } of rows) {
      const got = EVAL_LABELS.filter((l) => (chances.get(l.name) ?? 0) >= cut).map((l) => l.name)
      const bad = got.filter((l) => !c.labels.includes(l) && !c.labelsMaybe?.includes(l))
      const miss = c.labels.filter((l) => !got.includes(l))
      added += got.length
      wrong += bad.length
      missed += miss.length
      if (!bad.length && !miss.length) exact++
    }
    const wanted = rows.reduce((n, r) => n + r.c.labels.length, 0)
    console.log(
      `  from ${cut.toFixed(1)}: ${added} labels added, ${wrong} wrong (${pct(added - wrong, added)} right), ${missed}/${wanted} missed, ${pct(exact, rows.length)} of chats exactly right`,
    )
  }
  console.log('\nPer label at 0.8 (wrong / missed):')
  for (const l of EVAL_LABELS) {
    const wrong = rows.filter(
      ({ c, chances }) =>
        (chances.get(l.name) ?? 0) >= 0.8 && !c.labels.includes(l.name) && !c.labelsMaybe?.includes(l.name),
    )
    const missed = rows.filter(({ c, chances }) => c.labels.includes(l.name) && (chances.get(l.name) ?? 0) < 0.8)
    console.log(
      `  ${l.name.padEnd(10)} wrong ${wrong.length} ${wrong.map((r) => `${r.c.id}(${(r.chances.get(l.name) ?? 0).toFixed(2)})`).join(' ')} · missed ${missed.length} ${missed.map((r) => `${r.c.id}(${(r.chances.get(l.name) ?? 0).toFixed(2)})`).join(' ')}`,
    )
  }
}

/**
 * The decisions the app makes when a shop has no TypeSafe key: decideWithChatModel, the same function and
 * timeout as live, on every case. Topic isn't asked live, so only reply, person and remember are scored.
 */
async function decideEval(label: string) {
  const started = Date.now()
  const rows: {
    c: Case
    out?: { needsReply: number; handover: number; memorable: number }
    ms: number
    error?: string
  }[] = []
  const queue = [...cases]
  await Promise.all(
    Array.from({ length: 8 }, async () => {
      for (let c = queue.shift(); c; c = queue.shift()) {
        const t = Date.now()
        try {
          const out = await decideWithChatModel(
            { messages: c.chat.map(([from, text]) => ({ from, text })) },
            AbortSignal.timeout(30_000),
          )
          rows.push({ c, out, ms: Date.now() - t })
        } catch (err) {
          rows.push({ c, ms: Date.now() - t, error: err instanceof Error ? err.message : String(err) })
        }
      }
    }),
  )
  const ok = rows.filter((r) => r.out) as ((typeof rows)[number] & { out: NonNullable<(typeof rows)[number]['out']> })[]
  const fields = [
    ['Needs a reply', (r: (typeof ok)[number]) => yes(r.out.needsReply) === r.c.reply],
    ['Needs a person', (r: (typeof ok)[number]) => yes(r.out.handover) === r.c.person],
    ['Worth remembering', (r: (typeof ok)[number]) => yes(r.out.memorable) === r.c.remember],
  ] as const
  const missed = ok.filter((r) => r.c.reply && !yes(r.out.needsReply))
  const ms = ok.map((r) => r.ms).sort((a, b) => a - b)
  const slow = ok.filter((r) => r.ms > 6000).length
  console.log(`\n## Live decisions on ${label}\n`)
  console.log(
    `${ok.length}/${rows.length} cases answered${rows.length - ok.length ? ` (${rows.length - ok.length} failed)` : ''}`,
  )
  for (const [name, check] of fields) console.log(`- ${name.padEnd(18)} ${pct(ok.filter(check).length, ok.length)}`)
  console.log(
    `- Missed replies     ${missed.length}${missed.length ? ` (${missed.map((r) => r.c.id).join(', ')})` : ''}`,
  )
  console.log(
    `- Speed              median ${ms[Math.floor(ms.length / 2)] ?? 0} ms, slowest ${ms.at(-1) ?? 0} ms; ${slow} over the app's 6 s limit · all in ${((Date.now() - started) / 1000).toFixed(1)} s`,
  )
  console.log('\nBy language (reply / person / remember):')
  for (const lang of [...new Set(rows.map((r) => r.c.lang))]) {
    const set = ok.filter((r) => r.c.lang === lang)
    console.log(
      `  ${lang.padEnd(8)} ${fields.map(([, check]) => pct(set.filter(check).length, set.length).padStart(6)).join(' ')}  (${set.length})`,
    )
  }
  const wrong = ok.filter((r) => fields.some(([, check]) => !check(r)))
  if (wrong.length) {
    console.log('\nWrong answers:')
    for (const r of wrong) {
      const bad = fields.filter(([, check]) => !check(r)).map(([name]) => name)
      console.log(`  ${r.c.id.padEnd(7)} ${bad.join(', ')} · "${r.c.chat.at(-1)?.[1].slice(0, 60)}"`)
    }
  }
  for (const r of rows.filter((r) => r.error)) console.log(`  failed ${r.c.id}: ${r.error}`)
}

/** How close to buying: each labelled chat through the live decisions call; "ready" is what the alert uses. */
async function buyingEval(key: string, route: JevRoute) {
  type BuyingCase = { id: string; chat: string[]; level: BuyingIntent }
  const list: BuyingCase[] = readFileSync(join(here, 'buying.jsonl'), 'utf8')
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l))
  console.log(`\n## Buying intent · ${list.length} chats`)
  let exact = 0
  let readyRight = 0
  for (const c of list) {
    const input: TriageInput = {
      messages: c.chat.map((line) => ({
        from: line.startsWith('Shop:') ? ('shop' as const) : ('customer' as const),
        text: line.replace(/^(Shop|Customer):\s*/, ''),
      })),
    }
    const out = await decideWithJev(input, key, AbortSignal.timeout(15_000), [], false, route).catch(() => null)
    const got = out?.buying
    if (got === c.level) exact++
    if ((got === 'ready') === (c.level === 'ready')) readyRight++
    console.log(`${got === c.level ? 'PASS' : 'MISS'}  ${c.id} want ${c.level}, got ${got ?? 'none'}`)
  }
  recordEval('triage', 'buying level', exact, list.length)
  recordEval('triage', 'buying ready', readyRight, list.length)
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
  if (!only || only === 'labels') {
    const key = checksKeyOf(await getAiSettings(db))
    if (!key) throw new Error('Decisions are off: add a TypeSafe key in Settings → AI model')
    await labelsEval(key)
  }
  if (!only || only === 'buying') {
    const settings = await getAiSettings(db)
    const jev = jevAccessOf(settings)
    if (!jev) console.log('Skipped buying: no Jev for Decisions')
    else await buyingEval(jev.key, jev.route)
  }
  if (only === 'decide') {
    const settings = await getAiSettings(db)
    await decideEval(`${settings.provider}/${settings.decisionsModel ?? settings.model}`)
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
