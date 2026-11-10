import type { DelegationStartContext, DelegationStartResult, ToolsInput } from '@mastra/core/agent'
import { Agent } from '@mastra/core/agent'
import type { BackgroundTask } from '@mastra/core/background-tasks'
import type { ProcessInputStepArgs, Processor } from '@mastra/core/processors'
import type { Workspace } from '@mastra/core/workspace'
import { aiLimitCached, currentShopId, getDb, inShop, notifyUsers } from '@omni/db'
import { log } from '@omni/log'
import { ToolResultCleaner } from '../guardrails/tool-results.ts'

/**
 * Background jobs for the operations agent: a long job ("check all products for missing sizes", "last month's
 * report") goes to this helper agent, which Mastra runs as a background task, so the owner keeps chatting and is told
 * when it's done. The helper only reads and works in the sandbox: it can't change the shop. When a job needs changes
 * it prepares them (out/changes.csv and check-changes), and the operations agent applies them in the chat, where the
 * owner approves them on the usual card.
 */

/** Steps one job may take; the owner's AI budget is checked before it starts. */
export const JOB_MAX_STEPS = 40
/** Jobs one shop may run at once: Mastra's limits are for the whole install. */
export const JOBS_PER_SHOP = 2
/** A job still running after this is stopped. */
export const JOB_TIMEOUT_MS = 30 * 60_000
/** The helper's id, and its name as the operations agent's subagent (its delegation tool). */
export const JOB_AGENT_ID = 'shop-job'
export const JOB_AGENT_KEY = 'shopJob'

/**
 * Every step of a job runs in the job's own shop, or not at all. Outside a shop the app connects as the database
 * owner and sees every shop, so a job that lost its shop (one started from someone else's request) must stop.
 */
export class JobShopGuard implements Processor {
  readonly id = 'job-shop-guard'
  processInputStep({ requestContext, abort }: ProcessInputStepArgs) {
    const shopId = requestContext?.get('shopId')
    if (!shopId || currentShopId() !== shopId) abort('This job lost its shop, so it stopped.')
  }
}

/** The helper agent: the operations agent's read tools, its sandbox and model, and no tool that changes the shop. */
export function jobAgent(deps: {
  tools: ToolsInput
  workspace: Workspace
  model: ConstructorParameters<typeof Agent>[0]['model']
}) {
  return new Agent({
    id: JOB_AGENT_ID,
    name: 'Background job',
    description:
      'Does one long job in the background while the owner keeps chatting: going through many products, orders or customers, or building a report or file. It can look things up, query the shop data and work in the sandbox, but it cannot change the shop. Give it the whole job in one prompt. It returns a short report: what it found, the files it saved, and the checkId of any changes it prepared.',
    instructions: [
      'You do one job for a shop in the background, then report back. Nobody is watching: work it through to the end without asking questions; if something is unclear, make the sensible choice and say so in your report.',
      'Use the lookups and query-shop-data for data, combine_lookups for many lookups at once, and the sandbox (Python) for files, reports and going through many rows. Save files in out/ and share each with share-sandbox-file.',
      'You cannot change the shop. If the job needs changes (prices, stock), work them out and write out/changes.csv with variant_id and new_price (or new_stock), then call check-changes, and put its checkId in your report: the owner approves them afterwards.',
      'Keep a short task list with task_write and task_update so progress shows.',
      'End with a short report in plain words: what you did, what you found (numbers), the files you shared, and any checkId.',
    ].join('\n\n'),
    model: deps.model,
    tools: deps.tools,
    workspace: deps.workspace,
    defaultOptions: { maxSteps: JOB_MAX_STEPS },
    inputProcessors: [new JobShopGuard()],
    outputProcessors: [new ToolResultCleaner()],
  })
}

/** The background jobs this shop has running now (Mastra keeps them; the resource id names the shop). */
async function runningJobs(shopId: string) {
  const { getMastra } = await import('../index.ts')
  const manager = getMastra().backgroundTaskManager
  if (!manager) return 0
  const { tasks } = await manager.listTasks({ status: 'running', agentId: 'shop-assistant' })
  return tasks.filter((t) => t.toolName.includes(JOB_AGENT_KEY) && t.resourceId?.startsWith(`shop:${shopId}:`)).length
}

/**
 * Before the operations agent hands off a job: in a shop, within the shop's AI budget and job limit. The job carries
 * its shop (checked on every step) and its step budget.
 */
export async function startJob(context: DelegationStartContext): Promise<DelegationStartResult> {
  if (context.primitiveId !== JOB_AGENT_ID) return { proceed: true }
  const shopId = currentShopId()
  if (!shopId) return { proceed: false, rejectionReason: 'No shop: the job could not start.' }
  if ((await aiLimitCached(getDb())).paused) {
    return { proceed: false, rejectionReason: 'The shop reached its AI budget this month, so no background jobs now.' }
  }
  if ((await runningJobs(shopId)) >= JOBS_PER_SHOP) {
    return {
      proceed: false,
      rejectionReason: `${JOBS_PER_SHOP} jobs are already running; tell the owner to wait for one to finish.`,
    }
  }
  context.requestContext.set('shopId', shopId)
  return { proceed: true, modifiedMaxSteps: JOB_MAX_STEPS, threadMetadata: { shopId, job: true } }
}

type ChatMetadata = { shopId?: string; userId?: string; chatId?: string; agentKey?: string }

/** A finished job's report: the helper's last words. */
export const jobReport = (task: BackgroundTask) =>
  ((task.result as { text?: string } | undefined)?.text ?? String(task.result ?? '')).trim()

/** The job's report (or why it failed), short enough for a bell item and a Telegram message. */
function outcome(task: BackgroundTask) {
  if (task.status === 'cancelled') return 'It was interrupted (the app restarted). Ask again to run it.'
  if (task.status === 'failed') return `It stopped: ${task.error?.message ?? 'unknown error'}`
  return jobReport(task).slice(0, 600) || 'Done.'
}

/**
 * Tells the owner a background job ended: a bell item that opens the chat it ran from (and, like every bell item,
 * reaches their phone, Telegram and email). The chat itself gets the operations agent's summary from Mastra.
 */
export async function jobEnded(task: BackgroundTask) {
  if (!task.toolName.includes(JOB_AGENT_KEY) || !task.threadId) return
  try {
    const { getMastra } = await import('../index.ts')
    const memory = await getMastra().getAgentById('shop-assistant').getMemory()
    const thread = await memory?.getThreadById({ threadId: task.threadId })
    const meta = (thread?.metadata ?? {}) as ChatMetadata
    if (!meta.shopId || !meta.userId) return
    const prompt = String((task.args as { prompt?: string }).prompt ?? 'Background job')
    await inShop(meta.shopId, () =>
      notifyUsers(getDb(), [meta.userId as string], {
        kind: 'job',
        actorType: 'ai',
        chatId: meta.chatId ?? null,
        body: `${task.status === 'completed' ? 'Job done' : 'Job stopped'}: ${prompt.slice(0, 80)}\n${outcome(task)}`,
      }),
    )
  } catch (err) {
    log.warn('[jobs] owner not told a job ended', err)
  }
}

/**
 * Jobs a restart cut short: their process is gone (its lease ran out), and they aren't resumed, since a resumed job
 * would run outside its shop. Each is ended, and its owner told to ask again. Run once when a process starts.
 */
export async function endInterruptedJobs() {
  const { getMastra } = await import('../index.ts')
  const manager = getMastra().backgroundTaskManager
  if (!manager) return
  const { tasks } = await manager.listTasks({ status: ['running', 'pending'], agentId: 'shop-assistant' })
  const now = Date.now()
  for (const task of tasks) {
    if (!task.toolName.includes(JOB_AGENT_KEY)) continue
    if (task.leaseExpiresAt && task.leaseExpiresAt.getTime() > now) continue
    await manager.cancel(task.id).catch((err) => log.warn('[jobs] interrupted job not ended', err))
  }
}
