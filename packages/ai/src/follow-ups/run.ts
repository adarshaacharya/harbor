import { and, eq, getDb, goals, requireShopId, type StartGoal, startGoal } from '@harbor/db'
import { log } from '@harbor/log'
import { MastraError } from '@mastra/core/error'
import { type Ending, finishGoal } from './finish.ts'
import { WAIT_STEP, type Wake } from './plan.ts'

/**
 * The app's Mastra, with the follow-up workflow registered. Loaded when first used, not imported: the agents' tools start and end
 * follow-ups, and the app's entry (which registers the workflow) imports those agents.
 */
const mastra = async () => (await import('../index.ts')).getMastra()

/** A wake that came too late to matter: another one got there first, or the run is mid-turn. */
const LOST_RACE = new Set(['WORKFLOW_RESUME_ALREADY_CLAIMED', 'WORKFLOW_RUN_NOT_SUSPENDED'])

/** Starts the goal's run; it waits at once, and the sweeper wakes it when it is due (in the worker). */
async function startRun(goalId: string, shopId: string) {
  const run = await (await mastra()).getWorkflow('followUp').createRun({ runId: goalId, resourceId: shopId })
  await run.start({ inputData: { goalId, shopId } })
  return run
}

/**
 * Starts a follow-up in the current shop: the goal (the shop's record of it, shown in the chat and on Goals) and its
 * run. Returns undefined when an equal one is already running (see startGoal).
 */
export async function beginFollowUp(input: StartGoal) {
  const goal = await startGoal(getDb(), input)
  if (goal) await startRun(goal.id, goal.shopId)
  return goal
}

/**
 * Wakes a waiting follow-up in the current shop. Returns false when nothing was woken: the run is mid-turn (it saves
 * its own next step), or another wake got there first. A goal whose run is missing (it ran before runs, or its
 * record was cleaned up) gets a new one.
 */
export async function wakeFollowUp(goalId: string, wake: Wake) {
  const wf = (await mastra()).getWorkflow('followUp')
  const state = await wf.getWorkflowRunById(goalId)
  const run = state ? await wf.createRun({ runId: goalId }) : await startRun(goalId, requireShopId())
  if (state && state.status !== 'suspended') {
    if (state.status !== 'running') log.warn(`[follow-up] goal ${goalId} is active but its run is ${state.status}`)
    return false
  }
  try {
    await run.resume({ step: [...WAIT_STEP], resumeData: wake })
    return true
  } catch (err) {
    if (err instanceof MastraError && LOST_RACE.has(err.id)) return false
    throw err
  }
}

/**
 * Ends an active follow-up in the current shop (a teammate pressed Stop, the AI marked it reached in live chat).
 * Its run finishes it; a run that is mid-turn sees the goal ended at its next step. Returns false when it already
 * ended.
 */
export async function endFollowUp(goalId: string, ending: Ending) {
  const [goal] = await getDb()
    .select()
    .from(goals)
    .where(and(eq(goals.id, goalId), eq(goals.status, 'active')))
  if (!goal) return false
  const { status, outcome, tell } = ending
  if (await wakeFollowUp(goalId, { kind: 'end', status, outcome, tell })) return true
  return Boolean(await finishGoal(goal, ending))
}
