/**
 * What a sales reply must get right, written as data in each case's ground truth (a Mastra dataset stores data, not
 * functions), so every check shows in Studio. One scorer, `reply-checks`, scores the share of a case's checks the run
 * passed and names the ones it missed; evals gate on it (every check of every case).
 *
 * A check reads the run's output (`ReplyRun`): what the AI said on each turn, the tools it called, and facts the
 * eval's task looked up afterwards (an order's status, a planned follow-up…).
 */
import { createScorer } from '@mastra/core/evals'

/** A regular expression as data. */
export type Pattern = { pattern: string; flags?: string }
export type Bound = { min?: number; max?: number }

export type Check = { name: string } /** The reply (the last one, or turn `turn` from 0) matches. */ & (
  | { says: Pattern; turn?: number }
  /**
   * The reply doesn't match; with `unlessShopSays`, a match the shop's own words also hold (its skills, its
   * knowledge) is no invention, so it passes (the task lists those in `excused`).
   */
  | { never: Pattern; turn?: number; unlessShopSays?: boolean }
  /** The agent called a tool whose name matches. */
  | { called: Pattern }
  /** A fact equals this (null for "none"). */
  | { fact: string; is: unknown }
  /** A fact isn't this. */
  | { fact: string; isNot: unknown }
  /** A number fact (or a list's length) is within bounds. */
  | { fact: string; min?: number; max?: number }
  /** Every number in a list fact is within bounds (true for an empty list). */
  | { fact: string; every: Bound }
  /** Some number in a list fact is within bounds. */
  | { fact: string; some: Bound }
  /** One of these passes. */
  | { anyOf: Check[] }
)

/** A run's output as the checks read it; the eval's own facts sit beside these. */
export type ReplyRun = {
  /** What the AI said, one per customer turn. */
  replies: string[]
  /** The tools it called, by name. */
  tools: string[]
  /** Matches of `unlessShopSays` checks that the shop's own words hold. */
  excused?: string[]
  [fact: string]: unknown
}

export type Checked = { checks: Check[] }

const regex = (p: Pattern) => new RegExp(p.pattern, p.flags)
const within = (b: Bound, n: number) => (b.min === undefined || n >= b.min) && (b.max === undefined || n <= b.max)
const numbers = (v: unknown) => (Array.isArray(v) ? v.filter((n): n is number => typeof n === 'number') : [])

function passes(c: Check, run: ReplyRun): boolean {
  const reply = (turn?: number) => (turn === undefined ? run.replies.at(-1) : run.replies[turn]) ?? ''
  if ('anyOf' in c) return c.anyOf.some((x) => passes(x, run))
  if ('says' in c) return regex(c.says).test(reply(c.turn))
  if ('never' in c) {
    const hit = reply(c.turn).match(regex(c.never))?.[0]
    return !hit || Boolean(c.unlessShopSays && run.excused?.includes(hit))
  }
  if ('called' in c) return run.tools.some((t) => regex(c.called).test(t))
  const value = run[c.fact]
  const same = (x: unknown) => JSON.stringify(value ?? null) === JSON.stringify(x ?? null)
  if ('is' in c) return same(c.is)
  if ('isNot' in c) return !same(c.isNot)
  if ('every' in c) return numbers(value).every((n) => within(c.every, n))
  if ('some' in c) return numbers(value).some((n) => within(c.some, n))
  const n = Array.isArray(value) ? value.length : value
  return typeof n === 'number' && within(c, n)
}

/** The checks a run missed. */
export function missed(run: ReplyRun | null, truth: unknown) {
  const checks = (truth as Checked | null)?.checks ?? []
  return run ? checks.filter((c) => !passes(c, run)) : checks
}

/** Every `unlessShopSays` match in a run's replies that the shop's own words (lowercase) also hold. */
export function excusedIn(replies: string[], truth: unknown, shopWords: string) {
  const checks = (truth as Checked | null)?.checks ?? []
  return checks.flatMap((c) => {
    if (!('never' in c) || !c.unlessShopSays) return []
    const hit = ((c.turn === undefined ? replies.at(-1) : replies[c.turn]) ?? '').match(regex(c.never))?.[0]
    return hit && shopWords.includes(hit.toLowerCase().replace(/\s+/g, ' ')) ? [hit] : []
  })
}

export const replyChecksScorer = createScorer({
  id: 'reply-checks',
  description:
    'Share of the case’s checks the reply passes: what it says, the tools it called, what it changed (1 = all)',
})
  .generateScore(({ run }) => {
    const all = ((run.groundTruth as Checked | null)?.checks ?? []).length
    return all ? (all - missed(run.output as ReplyRun | null, run.groundTruth).length) / all : 0
  })
  .generateReason(({ run }) => {
    const misses = missed(run.output as ReplyRun | null, run.groundTruth)
    return misses.length ? `Missed: ${misses.map((c) => c.name).join('; ')}` : 'All checks passed'
  })

/** One line about a run, for a case that missed. */
export const describeRun = (run: ReplyRun) =>
  `${run.tools.join(',') || 'no tools'} · ${(run.replies.at(-1) ?? '').replace(/\s+/g, ' ').slice(0, 300)}`
