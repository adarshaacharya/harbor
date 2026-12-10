import { endGoal, eq, type Goal, getDb, notifyTeam, orders, routineRuns, routines } from '@harbor/db'
import type { GoalStatus } from '@harbor/shared'

export type Ending = {
  status: Exclude<GoalStatus, 'active'>
  outcome: string
  /** Tell the team even when the routine says "never tell me" (the customer would otherwise miss out). */
  tell?: boolean
  aiTraceId?: string | null
}

/**
 * Ends a follow-up in the current shop. One that failed is the team's to pick up, so they hear why in the chat's
 * bell item, and a routine's shows on Home and in its runs as needing them (with its order and chat), unless the
 * routine says "never tell me" or it was a nudge the AI planned for itself: then it just ends, as cancelled.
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
    if (goal.routineId) await needsTeam(goal, ending.outcome)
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

/**
 * A routine's follow-up the team must pick up, as a run of that routine that needs them: it shows on Home until
 * opened. The report links the order and the chat, where the team acts (ship, call, cancel).
 */
async function needsTeam(goal: Goal, outcome: string) {
  const db = getDb()
  const routineId = goal.routineId
  if (!routineId) return
  const [order] = goal.orderId
    ? await db.select({ number: orders.number }).from(orders).where(eq(orders.id, goal.orderId))
    : []
  const links = [
    order ? `[Open order #${order.number}](/orders?order=${order.number})` : '',
    goal.conversationId ? `[Open chat](/inbox/${goal.conversationId})` : '',
  ].filter(Boolean)
  const about = order ? `Order #${order.number}: ` : ''
  await db
    .insert(routineRuns)
    .values({
      routineId,
      source: 'event',
      key: `goal:${goal.id}`,
      status: 'done',
      outcome: 'needs_you',
      report: `${about}${outcome}${links.length ? `\n\n${links.join(' · ')}` : ''}`,
      finishedAt: new Date(),
    })
    .onConflictDoNothing()
}
