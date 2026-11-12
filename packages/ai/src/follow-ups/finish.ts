import { endGoal, eq, type Goal, getDb, notifyTeam, routines } from '@omni/db'
import type { GoalStatus } from '@omni/shared'

export type Ending = {
  status: Exclude<GoalStatus, 'active'>
  outcome: string
  /** Tell the team even when the routine says "never tell me" (the customer would otherwise miss out). */
  tell?: boolean
  aiTraceId?: string | null
}

/**
 * Ends a follow-up in the current shop. One that failed is the team's to pick up, so they hear why in the chat's
 * bell item, unless its routine says "never tell me" or it was a nudge the AI planned for itself: then it just
 * ends, as cancelled.
 */
export async function finishGoal(goal: Goal, ending: Ending) {
  const db = getDb()
  const extra = { aiTraceId: ending.aiTraceId }
  if (ending.status !== 'failed') return endGoal(db, goal.id, ending.status, ending.outcome, extra)
  const [routine] = goal.routineId
    ? await db.select({ notify: routines.notify }).from(routines).where(eq(routines.id, goal.routineId))
    : []
  const quiet = goal.kind === 'nudge' || (routine?.notify === 'never' && !ending.tell)
  if (quiet) return endGoal(db, goal.id, 'cancelled', ending.outcome, extra)
  const ended = await endGoal(db, goal.id, 'failed', ending.outcome, extra)
  if (ended) {
    await notifyTeam(db, {
      kind: 'goal',
      conversationId: goal.conversationId,
      orderId: goal.orderId,
      actorType: 'ai',
      body: `${goal.objective}: ${ending.outcome}`,
    })
  }
  return ended
}
