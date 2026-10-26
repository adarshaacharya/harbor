import {
  type AutopilotSettings,
  DEFAULT_AUTOPILOT,
  type GoalEventItem,
  type GoalKind,
  type GoalStatus,
} from '@omni/shared'
import { and, desc, eq } from 'drizzle-orm'
import { getAiSettings } from './ai.ts'
import type { Db } from './index.ts'
import { goalEvents, goals } from './schema.ts'

export type Goal = typeof goals.$inferSelect

/** The shop's autopilot rules, with defaults for anything not saved yet. */
export async function getAutopilot(db: Db): Promise<AutopilotSettings> {
  const saved = (await getAiSettings(db)).autopilot
  return {
    collectPayment: { ...DEFAULT_AUTOPILOT.collectPayment, ...saved?.collectPayment },
    restockNotice: { ...DEFAULT_AUTOPILOT.restockNotice, ...saved?.restockNotice },
    codCheck: { ...DEFAULT_AUTOPILOT.codCheck, ...saved?.codCheck },
    winBack: { ...DEFAULT_AUTOPILOT.winBack, ...saved?.winBack },
    afterDelivery: { ...DEFAULT_AUTOPILOT.afterDelivery, ...saved?.afterDelivery },
    morningRound: { ...DEFAULT_AUTOPILOT.morningRound, ...saved?.morningRound },
    learning: { ...DEFAULT_AUTOPILOT.learning, ...saved?.learning },
    quietHours: { ...DEFAULT_AUTOPILOT.quietHours, ...saved?.quietHours },
  }
}

export async function addGoalEvent(
  db: Db,
  goalId: string,
  kind: GoalEventItem['kind'],
  detail: string,
  extra: { messageId?: string; aiTraceId?: string | null } = {},
) {
  await db
    .insert(goalEvents)
    .values({ goalId, kind, detail, messageId: extra.messageId, aiTraceId: extra.aiTraceId ?? null })
}

export type StartGoal = {
  kind: GoalKind
  objective: string
  conversationId?: string | null
  contactId?: string | null
  orderId?: string | null
  variantId?: string | null
  nextCheckAt?: Date | null
  maxAttempts?: number
  gapHours?: number
  deadlineAt?: Date | null
  createdBy: 'ai' | 'user' | 'system'
  createdByUserId?: string | null
}

/** Starts a goal; returns undefined when this order already has one of the kind. */
export async function startGoal(db: Db, input: StartGoal) {
  const [goal] = await db.insert(goals).values(input).onConflictDoNothing().returning()
  if (goal) await addGoalEvent(db, goal.id, 'created', input.objective)
  return goal
}

/** Ends an active goal. A goal that already ended is left as it was. */
export async function endGoal(
  db: Db,
  goalId: string,
  status: Exclude<GoalStatus, 'active'>,
  outcome: string,
  extra: { aiTraceId?: string | null } = {},
) {
  const [ended] = await db
    .update(goals)
    .set({ status, outcome, nextCheckAt: null, completedAt: new Date() })
    .where(and(eq(goals.id, goalId), eq(goals.status, 'active')))
    .returning()
  if (ended) await addGoalEvent(db, goalId, status, outcome, extra)
  return ended
}

export const activeGoals = (db: Db, conversationId: string) =>
  db
    .select()
    .from(goals)
    .where(and(eq(goals.conversationId, conversationId), eq(goals.status, 'active')))
    .orderBy(desc(goals.createdAt))

/** Today's local date in the shop's time zone, e.g. "2026-10-27". */
export const shopDate = (timezone: string, at = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at)
