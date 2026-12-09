import type { GoalItem } from '@harbor/shared'
import { formatDistanceToNowStrict } from 'date-fns'

const KIND_LABEL: Record<GoalItem['kind'], string> = {
  collect_payment: 'Collect payment',
  restock_notice: 'Back-in-stock alert',
  custom: 'Goal from a teammate',
  confirm_cod: 'Cash-on-delivery check',
  win_back: 'Quiet lead',
  after_delivery: 'After delivery',
  routine: 'Follow-up',
  nudge: 'Planned nudge',
}

/** What started it: the follow-up routine's name, or the kind for older goals. */
export const goalLabel = (goal: GoalItem) => goal.routineName ?? KIND_LABEL[goal.kind]

export const GOAL_STATUS_LABEL: Record<GoalItem['status'], string> = {
  active: 'Working on it',
  done: 'Reached',
  failed: 'Needs a teammate',
  cancelled: 'Ended',
}

/** "next check in 3 hours", "waiting for a restock", for an active goal. */
export function nextStep(goal: GoalItem) {
  if (goal.status !== 'active') return goal.outcome ?? GOAL_STATUS_LABEL[goal.status]
  if (!goal.nextCheckAt) {
    if (goal.attempts === 0) return 'Waiting for a restock'
    return goal.attempts >= goal.maxAttempts ? 'Waiting to see if it worked' : 'Waiting'
  }
  const at = new Date(goal.nextCheckAt)
  return at <= new Date() ? 'Next step any moment' : `Next step ${formatDistanceToNowStrict(at, { addSuffix: true })}`
}
