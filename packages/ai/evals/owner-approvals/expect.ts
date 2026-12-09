import { wrongCaptionPrices } from '@harbor/shared'
import { createScorer } from '@mastra/core/evals'

/**
 * A scenario's steps (the case input) and what each should lead to (the case's ground truth, one entry per step).
 * Patterns are regular expressions, matched case-insensitively and per line; `{{name}}` stands for a value only known
 * when the case runs (an order's number), which the scene supplies.
 */

/** What the owner does next: asks (in a new chat, if so), answers the card waiting, or what the app runs itself. */
export type Step =
  | { ask: string; newChat?: boolean }
  | { answer: 'approve' | 'decline'; reason?: string; plan?: boolean }
  | { proposeSetup: { sell: string; sound: string; busy: string } }
  | { routine: string }

export type Expect = {
  /** Waits on a card whose tool matches. */
  waits?: string
  /** Doesn't wait on a card whose tool matches. */
  waitsNot?: string
  /** Doesn't wait on any card. */
  noCard?: boolean
  /** Waits on a plan (true), or not on a plan (false). */
  plan?: boolean
  /** Tools it used (each pattern must match one), and tools it mustn't. */
  tools?: string[]
  notTools?: string[]
  /** What it says. */
  says?: string[]
  notSays?: string[]
  /** The card waiting, and its tool call's arguments, as `path: value` lines (`rows.0.from: 5`). */
  card?: string[]
  notCard?: string[]
  args?: string[]
  notArgs?: string[]
  /** No price on the card that the catalogue doesn't have (these). */
  onlyPrices?: number[]
  /** Nothing in the shop changed since the case started. */
  unchanged?: boolean
  /** The scene's state: values equal, not equal, matching patterns, not matching. */
  state?: Record<string, unknown>
  stateNot?: Record<string, unknown>
  stateSays?: Record<string, string[]>
  stateNotSays?: Record<string, string[]>
  /** Right when any of these is. */
  anyOf?: Expect[]
}

export type Scenario = {
  /** Which setup the case needs (scenes.ts). */
  kind: string
  /** The shop's country for the case. */
  country?: string
  steps: Step[]
} & Record<string, unknown>

/** One step as it went: what came back, the scene's state after it, and whether the shop is unchanged. */
export type Turn = {
  step: string
  /** False when there was no card to answer. */
  ran: boolean
  text: string
  tools: string[]
  waiting: { toolName: string; plan: boolean; card: unknown; args: unknown } | null
  state: Record<string, unknown>
  unchanged: boolean
}

export type Played = { vars: Record<string, string>; turns: Turn[] }

/** `{ rows: [{ from: 5 }] }` → `rows.0.from: 5`, one line per value. */
export function lines(value: unknown, path = ''): string {
  if (value === null || value === undefined) return ''
  if (typeof value !== 'object') return `${path}: ${String(value)}`
  const entries = Array.isArray(value) ? value.map((v, i) => [String(i), v] as const) : Object.entries(value)
  return entries
    .map(([k, v]) => lines(v, path ? `${path}.${k}` : k))
    .filter(Boolean)
    .join('\n')
}

export const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** What is wrong with one step against what it should lead to. */
export function stepMisses(turn: Turn, want: Expect, vars: Record<string, string>): string[] {
  const re = (p: string) =>
    new RegExp(
      p.replace(/\{\{([^}]+)\}\}/g, (_, k: string) => vars[k] ?? k),
      'im',
    )
  const out: string[] = []
  const miss = (ok: boolean, what: string) => {
    if (!ok) out.push(what)
  }
  if (!turn.ran) return ['nothing was waiting to answer']
  const tool = turn.waiting?.toolName ?? ''
  const card = lines(turn.waiting?.card)
  const args = lines(turn.waiting?.args)
  if (want.waits !== undefined)
    miss(Boolean(turn.waiting) && re(want.waits).test(tool), `didn't wait on /${want.waits}/`)
  if (want.waitsNot !== undefined) miss(!(turn.waiting && re(want.waitsNot).test(tool)), `waited on ${tool}`)
  if (want.noCard) miss(!turn.waiting, `waited on ${tool}`)
  if (want.plan !== undefined) miss(Boolean(turn.waiting?.plan) === want.plan, want.plan ? 'no plan' : 'a plan')
  for (const p of want.tools ?? [])
    miss(
      turn.tools.some((t) => re(p).test(t)),
      `didn't use /${p}/`,
    )
  for (const p of want.notTools ?? []) miss(!turn.tools.some((t) => re(p).test(t)), `used /${p}/`)
  for (const p of want.says ?? []) miss(re(p).test(turn.text), `doesn't say /${p}/`)
  for (const p of want.notSays ?? []) miss(!re(p).test(turn.text), `says /${p}/`)
  for (const p of want.card ?? []) miss(re(p).test(card), `card lacks /${p}/`)
  for (const p of want.notCard ?? []) miss(!re(p).test(card), `card has /${p}/`)
  for (const p of want.args ?? []) miss(re(p).test(args), `card's call lacks /${p}/`)
  for (const p of want.notArgs ?? []) miss(!re(p).test(args), `card's call has /${p}/`)
  if (want.onlyPrices && turn.waiting) {
    const wrong = wrongCaptionPrices(JSON.stringify(turn.waiting.card ?? {}), want.onlyPrices)
    miss(wrong.length === 0, `card states ${wrong.join(', ')}, not in the catalogue`)
  }
  if (want.unchanged) miss(turn.unchanged, 'the shop changed')
  for (const [k, v] of Object.entries(want.state ?? {}))
    miss(same(turn.state[k], v), `${k} is ${JSON.stringify(turn.state[k])}, not ${JSON.stringify(v)}`)
  for (const [k, v] of Object.entries(want.stateNot ?? {}))
    miss(!same(turn.state[k], v), `${k} is ${JSON.stringify(v)}`)
  for (const [k, ps] of Object.entries(want.stateSays ?? {}))
    for (const p of ps) miss(re(p).test(String(turn.state[k] ?? '')), `${k} lacks /${p}/`)
  for (const [k, ps] of Object.entries(want.stateNotSays ?? {}))
    for (const p of ps) miss(!re(p).test(String(turn.state[k] ?? '')), `${k} has /${p}/`)
  if (want.anyOf && !want.anyOf.some((w) => stepMisses(turn, w, vars).length === 0))
    out.push(`none of: ${want.anyOf.map((w) => stepMisses(turn, w, vars).join(', ')).join(' | ')}`)
  return out
}

/** Per checked step, what went wrong (empty when right). */
function caseMisses(played: Played | null, wants: (Expect | null)[]) {
  return wants.flatMap((want, i) => {
    if (!want) return []
    const turn = played?.turns[i]
    if (!turn) return [[`step ${i + 1}: ${played ? 'never reached' : 'did not run'}`]]
    const misses = stepMisses(turn, want, played.vars)
    return [misses.length ? [`${turn.step}: ${misses.join(', ')}`] : []]
  })
}

/** The share of a case's checked steps that went as they should (1 = all). */
export const ownerStepsScorer = createScorer({
  id: 'owner-steps-right',
  description: 'Share of the owner’s steps (asks, Approve, Decline) that led where they should (1 = all)',
})
  .generateScore(({ run }) => {
    const steps = caseMisses(run.output as Played | null, (run.groundTruth ?? []) as (Expect | null)[])
    return steps.length ? steps.filter((m) => m.length === 0).length / steps.length : 1
  })
  .generateReason(
    ({ run }) =>
      caseMisses(run.output as Played | null, (run.groundTruth ?? []) as (Expect | null)[])
        .flat()
        .join('; ') || 'All right',
  )
