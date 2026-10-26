import type { GoalItem } from '@omni/shared'
import { formatDistanceToNowStrict } from 'date-fns'

export const GOAL_KIND_LABEL: Record<GoalItem['kind'], string> = {
  collect_payment: 'Collect payment',
  restock_notice: 'Back-in-stock alert',
  custom: 'Goal from a teammate',
  confirm_cod: 'Cash-on-delivery check',
  win_back: 'Quiet lead',
  after_delivery: 'After delivery',
}

export const GOAL_STATUS_LABEL: Record<GoalItem['status'], string> = {
  active: 'Working on it',
  done: 'Reached',
  failed: 'Needs a teammate',
  cancelled: 'Stopped',
}

/** "next check in 3 hours", "waiting for a restock", for an active goal. */
export function nextStep(goal: GoalItem) {
  if (goal.status !== 'active') return goal.outcome ?? GOAL_STATUS_LABEL[goal.status]
  if (!goal.nextCheckAt) return goal.kind === 'restock_notice' ? 'Waiting for a restock' : 'Waiting'
  const at = new Date(goal.nextCheckAt)
  return at <= new Date() ? 'Next step any moment' : `Next step ${formatDistanceToNowStrict(at, { addSuffix: true })}`
}
