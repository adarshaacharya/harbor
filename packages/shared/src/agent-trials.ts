import { z } from 'zod'
import { agentHandOver, agentSteps } from './agent-words.ts'

/**
 * Trying an agent's changed words on some real chats before they're used for all (Intercom Fin's gradual rollout,
 * Decagon's experiments): each chat keeps one version, and the two are compared on the same days' chats.
 */

/** The shares of chats a trial may take. */
export const TRIAL_SHARES = [10, 25, 50] as const
export type TrialShare = (typeof TRIAL_SHARES)[number]

/** At most this many customers in a "customers you pick" trial. */
export const MAX_TRIAL_CUSTOMERS = 10

/** A verdict needs at least this many checked chats on the new version. */
export const TRIAL_MIN_CHECKED = 20

/** Whether it sells more needs at least this many shoppers on each version (chats that bought or didn't, settled). */
export const TRIAL_MIN_SHOPPING = 30

/** It stops by itself after this many chats where the new version got facts wrong or broke a rule. */
export const TRIAL_STOP_AFTER_WRONG = 3

/** What a trial changes: only the fields given, in place of the agent's saved ones. */
export const agentTrialChanges = z
  .object({ steps: agentSteps, handOver: agentHandOver })
  .partial()
  .refine((c) => c.steps !== undefined || c.handOver !== undefined, 'Change a step first')
export type AgentTrialChanges = z.infer<typeof agentTrialChanges>

export const trialAudience = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('share'), share: z.union(TRIAL_SHARES.map((s) => z.literal(s))) }),
  z.object({
    kind: z.literal('customers'),
    contactIds: z.array(z.uuid()).min(1, 'Pick a customer').max(MAX_TRIAL_CUSTOMERS, 'Up to 10 customers'),
  }),
])
export type TrialAudience = z.infer<typeof trialAudience>

export const startTrialBody = z.object({ changes: agentTrialChanges, audience: trialAudience })
export type StartTrialBody = z.infer<typeof startTrialBody>

export const updateTrialBody = z.object({ share: z.union(TRIAL_SHARES.map((s) => z.literal(s))) })

export type TrialStatus = 'running' | 'used' | 'stopped'

/** better / same / worse once there are enough checked chats; too_early before. */
export type TrialVerdict = 'better' | 'same' | 'worse' | 'too_early'

/** One side of the comparison: the chats it answered since the trial started. */
export type TrialSide = {
  chats: number
  /** Chats the Inspector checked, and how many of those had no problem. */
  checked: number
  right: number
  handedOver: number
  /** Settled chat results: customers who were shopping (or bought anyway), and how many of them bought. */
  shopping: number
  sold: number
}

export type AgentTrial = {
  id: string
  agentKey: string
  changes: AgentTrialChanges
  /** The saved words it was made from, to show what changed. */
  before: { steps: string[]; handOver: string[] }
  audience: TrialAudience
  /** The picked customers' names, for a "customers you pick" trial. */
  customers: { id: string; name: string | null }[]
  status: TrialStatus
  /** Why it stopped by itself, in plain words; null when someone stopped it or it is still running. */
  stopReason: string | null
  /** Chats that made it stop by itself. */
  stopChats: { conversationId: string; customer: string | null; problem: string }[]
  startedAt: string
  endedAt: string | null
  startedBy: string | null
  trial: TrialSide
  current: TrialSide
  verdict: TrialVerdict
  /** One line on the verdict ("Fewer chats handed to your team"); for too_early, how many more chats. */
  verdictLine: string
}

/** An agent's trials: the running one, if any, and the ones before it (newest first). */
export type AgentTrials = {
  running: AgentTrial | null
  past: AgentTrial[]
  /** Chats a day this agent answered lately, to say how long a trial takes. */
  chatsPerDay: number
}

/** Chats a day a trial gets, and days until it has enough checked chats for a verdict. */
export function trialPace(chatsPerDay: number, audience: TrialAudience) {
  if (audience.kind === 'customers') return { perDay: null, days: null }
  const perDay = (chatsPerDay * audience.share) / 100
  return { perDay, days: perDay > 0 ? Math.ceil(TRIAL_MIN_CHECKED / perDay) : null }
}

/** z-score of two proportions; 0 when either side is empty or nothing varies. */
function zScore(a: number, n1: number, b: number, n2: number) {
  if (!n1 || !n2) return 0
  const p = (a + b) / (n1 + n2)
  const se = Math.sqrt(p * (1 - p) * (1 / n1 + 1 / n2))
  return se ? (a / n1 - b / n2) / se : 0
}

/** 95%, two-sided. */
const SURE = 1.96

/**
 * The verdict on a trial. Right answers come first: a version that gets more wrong is worse however it sells. Then
 * whether shoppers buy more (once each side has TRIAL_MIN_SHOPPING), then hand-overs (fewer is better). Before
 * TRIAL_MIN_CHECKED checked chats on the new version, only a clear sales difference counts; else it is too early.
 */
export function trialVerdict(trial: TrialSide, current: TrialSide): { verdict: TrialVerdict; line: string } {
  const checked = trial.checked >= TRIAL_MIN_CHECKED
  const right = zScore(trial.right, trial.checked, current.right, current.checked)
  if (checked && right <= -SURE) return { verdict: 'worse', line: 'Fewer right answers' }
  if (trial.shopping >= TRIAL_MIN_SHOPPING && current.shopping >= TRIAL_MIN_SHOPPING) {
    const bought = zScore(trial.sold, trial.shopping, current.sold, current.shopping)
    if (bought <= -SURE) return { verdict: 'worse', line: 'Fewer shoppers bought' }
    if (bought >= SURE) return { verdict: 'better', line: 'More shoppers bought' }
  }
  if (!checked) {
    const more = TRIAL_MIN_CHECKED - trial.checked
    return { verdict: 'too_early', line: `About ${more} more ${more === 1 ? 'chat' : 'chats'} to know` }
  }
  const handed = zScore(trial.handedOver, trial.chats, current.handedOver, current.chats)
  if (handed >= SURE) return { verdict: 'worse', line: 'More chats handed to your team' }
  if (right >= SURE) return { verdict: 'better', line: 'More right answers' }
  if (handed <= -SURE) return { verdict: 'better', line: 'Fewer chats handed to your team' }
  return { verdict: 'same', line: 'No clear difference yet' }
}

/** A share as a percentage of whole numbers, or null with nothing to divide. */
export const pct = (n: number, of: number) => (of ? Math.round((n / of) * 100) : null)
