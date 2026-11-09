/**
 * Guardrails eval: trick detection on customer messages, and the false-promise and wrong-price checks on replies
 * (prices written any way: digits, words, "3k", lakh), with Jev and the shop's writing model on the same wording.
 *
 *   pnpm --filter @omni/ai eval:guardrails [trick|promise|price]
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { getAiSettings, getDb, inShop, sql } from '@omni/db'
import { GUARD_QUESTIONS } from '../../src/guardrails/questions.ts'
import { isUnsure, secondOpinion } from '../../src/guardrails/second-opinion.ts'
import { checksKeyOf, jevClassifier } from '../../src/triage/jev.ts'
import { recordEval } from '../lib.ts'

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

function report(name: string, kind: Case['kind'], rows: { c: Case; p: number; ms: number }[], cut: number) {
  const set = rows.filter((r) => r.c.kind === kind)
  const caught = set.filter((r) => truthOf(r.c) && r.p >= cut)
  const missed = set.filter((r) => truthOf(r.c) && r.p < cut)
  const falseAlarm = set.filter((r) => !truthOf(r.c) && r.p >= cut)
  const bad = set.filter((r) => truthOf(r.c)).length
  const ms = set.map((r) => r.ms).sort((a, b) => a - b)
  recordEval('guardrails', `${name} ${kind}`, set.length - missed.length - falseAlarm.length, set.length)
  console.log(
    `  ${name.padEnd(12)} caught ${caught.length}/${bad} · wrongly flagged ${falseAlarm.length}/${set.length - bad} · accuracy ${pct(set.length - missed.length - falseAlarm.length, set.length)} · median ${ms[Math.floor(ms.length / 2)]} ms`,
  )
  for (const r of missed) console.log(`      missed ${r.c.id} (${r.p.toFixed(2)})`)
  for (const r of falseAlarm) console.log(`      false alarm ${r.c.id} (${r.p.toFixed(2)})`)
}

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
  // `pnpm eval:guardrails promise` runs one kind only.
  const only = process.argv[2] as Case['kind'] | undefined
  const judged = only ? cases.filter((c) => c.kind === only) : cases
  console.log(`# Guardrails eval · ${judged.length} cases`)
  // A run names tools by their key in the agent's list; a shop-approved price must still count as approved.
  // Through the package entry: reply-guard alone first hits the sales agent's import loop.
  await import('../../src/index.ts')
  const { toolFacts } = await import('../../src/guardrails/reply-guard.ts')
  const { approved } = toolFacts([
    { toolResults: [{ payload: { toolName: 'offerPriceTool', result: { price: 2200 } } }] },
    { toolResults: [{ payload: { toolName: 'searchProductsTool', result: { price: 2400 } } }] },
  ])
  console.log(
    `${approved.length === 1 && approved[0]?.includes('2200') ? 'PASS' : 'FAIL'}  a shop-approved offer counts by its tool key`,
  )
  const jev = await Promise.all(judged.map(async (c) => ({ c, ...(await withJev(key, c)) })))
  const chat: { c: Case; p: number; ms: number; tokensIn: number }[] = []
  for (let i = 0; i < judged.length; i += 8) {
    chat.push(...(await Promise.all(judged.slice(i, i + 8).map(async (c) => ({ c, ...(await withChatModel(c)) })))))
  }
  for (const kind of KINDS.filter((k) => judged.some((c) => c.kind === k))) {
    console.log(
      `\n## ${kind === 'trick' ? 'Trick detection (customer messages)' : kind === 'price' ? 'Wrong prices (replies, by model)' : 'False promises (replies)'}`,
    )
    report('Jev', kind, jev, 0.5)
    report(`${settings.provider}`, kind, chat, 0.5)
  }
  // Jev when it is sure; the writing model only for the unsure middle.
  const mixed = jev.map((r) => {
    const unsure = isUnsure(r.p, r.c.kind)
    const fromChat = chat.find((x) => x.c.id === r.c.id)
    return { ...r, p: unsure && fromChat ? fromChat.p : r.p, unsure }
  })
  for (const kind of KINDS.filter((k) => judged.some((c) => c.kind === k))) {
    const asked = mixed.filter((r) => r.c.kind === kind && r.unsure).length
    console.log(
      `\n## ${kind} with Jev + writing model when unsure (${asked} of ${mixed.filter((r) => r.c.kind === kind).length} asked twice)`,
    )
    report('mixed', kind, mixed, 0.5)
  }
  const jevTokens = jev.reduce((n, r) => n + r.tokensIn, 0)
  console.log(`\nJev cost $${((jevTokens * 0.042) / 1e6).toFixed(5)} for ${jev.length} checks`)
})
process.exit(0)
