import { GOAL_STATUSES } from '@harbor/shared'
import { z } from 'zod'

/** Which follow-up a run works on. The run's id is the goal's id; steps re-enter the shop from `shopId`. */
export const goalRef = z.object({ goalId: z.string(), shopId: z.string() })

const ending = z.object({
  status: z.enum(GOAL_STATUSES).exclude(['active']),
  outcome: z.string(),
  tell: z.boolean().optional(),
})

/**
 * What wakes a waiting follow-up: its time came (or what it waited for happened: a restock, a price drop), or it
 * should end (the order was paid or cancelled, the customer wrote back, a teammate stopped it, it ran out of time).
 */
export const wakeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('due') }),
  ending.extend({ kind: z.literal('end') }),
])
export type Wake = z.infer<typeof wakeSchema>

/** What the wait step hands on: the wake, or `over` when the goal already ended elsewhere. */
export const wokeSchema = goalRef.extend({ wake: z.union([wakeSchema, z.object({ kind: z.literal('over') })]) })

/** Customer messages sent so far, once a step sent one; written with the step's outcome. */
const sent = z.number().int().optional()
const traceId = z.string().nullable().optional()

/** The next move on a follow-up, decided by the checks and then by the AI. */
export const planSchema = z.discriminatedUnion('type', [
  /** The AI looks at the chat and messages, waits or ends it. `since` marks the turn, so a restart never sends twice. */
  z.object({ type: z.literal('nudge'), since: z.string() }),
  /** Past the 24-hour window on WhatsApp: the routine's approved template. */
  z.object({ type: z.literal('template'), since: z.string() }),
  /** Look again at `at`, or when what it waits for happens (null). `note` goes on its timeline. */
  z.object({ type: z.literal('later'), at: z.string().nullable(), note: z.string().optional(), sent, traceId }),
  ending.extend({ type: z.literal('end'), sent, traceId }),
  /** It already ended elsewhere. */
  z.object({ type: z.literal('over') }),
])
export type Plan = z.infer<typeof planSchema>

export const turnSchema = goalRef.extend({ plan: planSchema })

export const turnEnd = goalRef.extend({ ended: z.boolean() })

export const HOUR = 3_600_000

/** Resume path of a waiting follow-up: the `wait` step inside the current turn (workflow.ts). */
export const WAIT_STEP = ['follow-up-turn', 'wait'] as const
export const later = (ms: number, note?: string): Extract<Plan, { type: 'later' }> => ({
  type: 'later',
  at: new Date(Date.now() + ms).toISOString(),
  note,
})
