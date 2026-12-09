import { aiLimitCached, currentShopId, getDb, inShop, notifyUsers } from '@harbor/db'
import { log } from '@harbor/log'
import type { DelegationStartContext, DelegationStartResult, ToolsInput } from '@mastra/core/agent'
import { Agent } from '@mastra/core/agent'
import type { BackgroundTask } from '@mastra/core/background-tasks'
import type { ProcessInputStepArgs, Processor } from '@mastra/core/processors'
import { createTool } from '@mastra/core/tools'
import type { Workspace } from '@mastra/core/workspace'
import { z } from 'zod'
import { ToolResultCleaner } from '../guardrails/tool-results.ts'
import { TaskCostCap } from '../task-cost.ts'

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
 * owner and sees every shop, so a job that lost its shop (one started from someone else's request) must stop. A job
 * also can't edit the assistant's memory notes (Mastra offers it the parent chat's memory tool): only the owner's
 * conversations shape those.
 */
export class JobShopGuard implements Processor {
  readonly id = 'job-shop-guard'
  processInputStep({ requestContext, abort, tools }: ProcessInputStepArgs) {
    const shopId = requestContext?.get('shopId')
    if (!shopId || currentShopId() !== shopId) abort('This job lost its shop, so it stopped.')
    if (tools && 'updateWorkingMemory' in tools) {
      const { updateWorkingMemory: _notes, ...rest } = tools
      return { tools: rest }
    }
  }
}

/** The helper's last call: its result line and report, as fields, for the job's card and bell item. */
export const REPORT_TOOL = 'report_job'

/**
 * How a job ends (like a coding agent's "attempt completion" tool). Its words aren't enough: a run's text joins every
 * step's ("I'll start by exploring the data…"), so the report's first line could be anything.
 */
const reportJob = createTool({
  id: 'report-job',
  description:
    'Ends the job with your report, once it passes its checks (else it says what to fix). Call it last; write nothing after it.',
  inputSchema: z.object({
    result: z
      .string()
      .describe(
        'What you found, in under 12 words, with the number that matters and no formatting, e.g. "16 of 18 products have no sizes" or "3 customers ordered twice this month". It shows on the job\'s card on its own, so never "Done…" or how the job went.',
      ),
    report: z
      .string()
      .describe(
        'In plain words: what you did, what you found (numbers), the path of each file you saved (e.g. out/missing-sizes.csv), and any checkId.',
      ),
  }),
  // Checked before the job may end: a report that falls short goes back with what to fix, and the job carries on.
  execute: async ({ result, report }, context) => {
    // Unknown outside a handoff (startJob starts the list): then the files aren't checked.
    const shared = (context.requestContext?.get('sharedFiles') as { name: string }[] | undefined)?.map((f) => f.name)
    const fix = reportProblems({ result, report }, shared)
    return fix.length ? { ok: false as const, fix } : { ok: true as const }
  },
})

/** The file a job writes the changes it prepared to (they go through check-changes, then the owner). */
const CHANGES_FILE = 'out/changes.csv'
const SAVED_FILE = /\bout\/[\w.()-]+\.(?:png|jpe?g|pdf|csv|xlsx)\b/gi
const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i

/**
 * What a job's report still needs before the job may end, in words for the helper (empty when it's fine): a result
 * line that reads as one on its card, every file it names actually shared (`shared`: their names), and the checkId of
 * changes it prepared.
 */
export function reportProblems(
  { result, report }: { result: string; report: string },
  shared: string[] | undefined,
): string[] {
  const fix: string[] = []
  const words = result.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) fix.push('Give a result: what you found, in a few words.')
  if (words.length > 12) fix.push(`Shorten the result to under 12 words (it has ${words.length}).`)
  if (/^(done|finished|completed|complete|all done)\b/i.test(result.trim()))
    fix.push('Start the result with what you found, not "Done".')
  const named = [...new Set(report.match(SAVED_FILE) ?? [])].filter((path) => path !== CHANGES_FILE)
  for (const path of shared ? named : [])
    if (!shared?.includes(path.slice(4)))
      fix.push(`Share ${path} with share-sandbox-file (or leave it out of the report).`)
  // Only when the report says it prepared changes: the sandbox is the teammate's, so an old file proves nothing.
  if (report.includes(CHANGES_FILE) && !UUID.test(report))
    fix.push(`You prepared ${CHANGES_FILE}: run check-changes and put its checkId in the report.`)
  return fix
}

/** The job's run ends at a report that passed its checks; Mastra would otherwise give the helper another step. */
const reported = ({ steps }: { steps: Array<{ toolResults: Array<{ toolName: string; output?: unknown }> }> }) =>
  Boolean(
    steps
      .at(-1)
      ?.toolResults.some((r) => r.toolName === REPORT_TOOL && (r.output as { ok?: boolean } | undefined)?.ok === true),
  )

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
      'When the job is done, call report_job with your result and report. It checks them: if it answers with things to fix, fix them and call it again. A passing report ends the job.',
    ].join('\n\n'),
    model: deps.model,
    tools: { ...deps.tools, [REPORT_TOOL]: reportJob },
    workspace: deps.workspace,
    defaultOptions: { maxSteps: JOB_MAX_STEPS, stopWhen: reported },
    inputProcessors: [new JobShopGuard(), new TaskCostCap()],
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
  // The files the job shares (share-sandbox-file adds them), which its report is checked against.
  context.requestContext.set('sharedFiles', [])
  return { proceed: true, modifiedMaxSteps: JOB_MAX_STEPS, threadMetadata: { shopId, job: true } }
}

type ChatMetadata = { shopId?: string; userId?: string; chatId?: string; agentKey?: string }

/** What a job is, for its card and bell item: the first line of the handoff (the assistant writes a short title there). */
export const jobTitle = (args: unknown) =>
  String((args as { prompt?: string } | undefined)?.prompt ?? '')
    .split('\n')[0]
    ?.replace(/^(task|title|job)\s*:\s*/i, '')
    .trim()
    .slice(0, 80) || 'Background job'

type SubagentResult = {
  text?: string
  subAgentToolResults?: { toolName?: string; toolCallId?: string; result?: unknown; args?: unknown }[]
}

const toolResults = (task: BackgroundTask) => (task.result as SubagentResult | undefined)?.subAgentToolResults ?? []

/** What the helper passed to report_job, if it got that far. */
const reportOf = (task: BackgroundTask) => {
  const reports = toolResults(task).filter((r) => r.toolName === REPORT_TOOL)
  // The one that passed its checks; else (out of steps) its last try.
  const report = reports.findLast((r) => (r.result as { ok?: boolean } | undefined)?.ok === true) ?? reports.at(-1)
  return report?.args as { result?: string; report?: string } | undefined
}

/** The files a job shared (share-sandbox-file), for its card. */
export const jobFiles = (task: BackgroundTask) =>
  ((task.result as SubagentResult | undefined)?.subAgentToolResults ?? []).flatMap((r) => {
    const out = r.result as { ok?: boolean; url?: string; name?: string; image?: boolean } | undefined
    return r.toolName === 'shareSandboxFile' && out?.ok && out.url && out.name
      ? [{ name: out.name, url: out.url, image: Boolean(out.image) }]
      : []
  })

/** A finished job's tool call ids. */
export const jobStepIds = (task: BackgroundTask) =>
  ((task.result as SubagentResult | undefined)?.subAgentToolResults ?? []).flatMap((r) =>
    r.toolCallId ? [r.toolCallId] : [],
  )

/** Steps a finished job took (its tool calls, not counting its report). */
export const jobSteps = (task: BackgroundTask) => toolResults(task).filter((r) => r.toolName !== REPORT_TOOL).length

/** The report's first line, without markdown: the job's result in a few words. */
export const firstLine = (text: string) =>
  text
    .split('\n')
    .map((l) =>
      l
        .replace(/[*_`#>]/g, '')
        .replace(/^\s*[-•]\s*/, '')
        .trim(),
    )
    .find(Boolean)
    ?.slice(0, 120) ?? null

/** All the helper wrote, every step's words joined (Mastra's subagent text). */
const jobText = (task: BackgroundTask) =>
  ((task.result as { text?: string } | undefined)?.text ?? String(task.result ?? '')).trim()

/** A finished job's report: what it gave report_job, or (if it never got there) all it wrote. */
export const jobReport = (task: BackgroundTask) => reportOf(task)?.report?.trim() || jobText(task)

/** A finished job's result in a few words, for its card: from report_job, or the first line it wrote. */
export const jobResult = (task: BackgroundTask) =>
  reportOf(task)?.result?.trim().slice(0, 120) || firstLine(jobText(task))

/** The job's report (or why it failed), short enough for a bell item and a Telegram message. */
function outcome(task: BackgroundTask) {
  if (task.status === 'cancelled') return 'It was interrupted (the app restarted). Ask again to run it.'
  if (task.status === 'failed') return `It stopped: ${task.error?.message ?? 'unknown error'}`
  const result = jobResult(task)
  return (
    [result, reportOf(task)?.report?.trim()].filter(Boolean).join('\n\n').slice(0, 600) ||
    jobReport(task).slice(0, 600) ||
    'Done.'
  )
}

/** A handoff the start checks refused (no budget, too many jobs): Mastra records it as a finished delegation. */
const REFUSED = '[Delegation Rejected]'
export const jobRefused = (task: BackgroundTask) => jobText(task).startsWith(REFUSED)
export const refusalReason = (task: BackgroundTask) => jobText(task).slice(REFUSED.length).trim()

/** Background work the owner sees on Tasks: a job, or a task handed to a specialist (`agent-team_<key>`). */
export const isOwnerTask = (task: Pick<BackgroundTask, 'toolName'>) =>
  task.toolName.includes(JOB_AGENT_KEY) || task.toolName.startsWith('agent-team_')

/** Whose chat a background task came from: its shop, teammate and chat (kept on the chat's thread). */
export async function taskOwner(task: Pick<BackgroundTask, 'threadId'>) {
  if (!task.threadId) return null
  const { getMastra } = await import('../index.ts')
  const memory = await getMastra().getAgentById('shop-assistant').getMemory()
  const thread = await memory?.getThreadById({ threadId: task.threadId })
  const meta = (thread?.metadata ?? {}) as ChatMetadata
  return meta.shopId && meta.userId ? { shopId: meta.shopId, userId: meta.userId, chatId: meta.chatId ?? null } : null
}

/**
 * Tells the owner background work ended: a bell item (which, like every bell item, reaches their phone, Telegram
 * and email). A job's opens the chat it ran from; a specialist's opens it on Tasks. The chat itself gets the
 * operations agent's summary from Mastra.
 */
export async function jobEnded(task: BackgroundTask) {
  // A refused job never ran: the assistant already told the owner in the chat.
  if (!isOwnerTask(task) || jobRefused(task)) return
  try {
    const owner = await taskOwner(task)
    if (!owner) return
    const team = task.toolName.startsWith('agent-team_')
    const done = task.status === 'completed'
    await inShop(owner.shopId, () =>
      notifyUsers(getDb(), [owner.userId], {
        kind: 'job',
        actorType: 'ai',
        chatId: owner.chatId,
        taskId: team ? task.id : null,
        body: `${done ? (team ? 'Task done' : 'Job done') : team ? 'Task stopped' : 'Job stopped'}: ${jobTitle(task.args)}\n${outcome(task)}`,
      }),
    )
  } catch (err) {
    log.warn('[jobs] owner not told a job ended', err)
  }
}

/** A running job renews its lease every few seconds; one this far past it has lost its process. */
const LEASE_GRACE_MS = 15_000
/** A job that never started running within this long never will (they start at once or not at all). */
const PENDING_LIMIT_MS = 2 * 60_000

/**
 * Jobs whose process is gone (a restart, a crash): their lease ran out and isn't being renewed. They aren't resumed,
 * since a resumed job would run outside its shop; each is ended and its owner told to ask again. Checked once a minute
 * from each process (a lease only runs out after the process stopped, so a check at startup alone misses them).
 */
export async function endInterruptedJobs() {
  const { getMastra } = await import('../index.ts')
  const manager = getMastra().backgroundTaskManager
  if (!manager) return
  const { tasks } = await manager.listTasks({ status: ['running', 'pending'], agentId: 'shop-assistant' })
  const now = Date.now()
  for (const task of tasks) {
    if (!isOwnerTask(task)) continue
    const lost = task.leaseExpiresAt
      ? task.leaseExpiresAt.getTime() < now - LEASE_GRACE_MS
      : task.createdAt.getTime() < now - PENDING_LIMIT_MS
    if (lost) await manager.cancel(task.id).catch((err) => log.warn('[jobs] interrupted job not ended', err))
  }
}

/** Keeps ending lost jobs, once a minute, for as long as the process runs. */
export function watchInterruptedJobs() {
  const check = () => void endInterruptedJobs().catch((err) => log.warn('[jobs] interrupted jobs not checked', err))
  check()
  setInterval(check, 60_000).unref()
}

/**
 * One step a running job took, from Mastra's live task events (`background-task-output` wraps the helper's own
 * stream): the tool it called, for its card. Null for any other event.
 */
export function jobStep(event: Record<string, unknown>): { toolCallId: string; tool: string; stepId?: string } | null {
  if (event.type !== 'background-task-output') return null
  const payload = event.payload as { toolCallId?: string; payload?: unknown } | undefined
  const toolCallId = payload?.toolCallId
  // The helper's chunk sits inside the tool-output chunk; find its tool call, however deep.
  const find = (value: unknown, depth = 0): { toolName: string; toolCallId?: string } | null => {
    if (!value || typeof value !== 'object' || depth > 5) return null
    const v = value as { type?: string; payload?: unknown; output?: unknown }
    const inner = v.payload as { toolName?: unknown; toolCallId?: unknown } | undefined
    if (v.type === 'tool-call' && typeof inner?.toolName === 'string') {
      return {
        toolName: inner.toolName,
        toolCallId: typeof inner.toolCallId === 'string' ? inner.toolCallId : undefined,
      }
    }
    return find(v.payload, depth + 1) ?? find(v.output, depth + 1)
  }
  const step = find(payload?.payload)
  return toolCallId && step
    ? { toolCallId, tool: step.toolName, ...(step.toolCallId ? { stepId: step.toolCallId } : {}) }
    : null
}

/** Stops one of the shop's running jobs (the owner's Stop on its card). */
export async function stopJob(taskId: string) {
  const { getMastra } = await import('../index.ts')
  await getMastra().backgroundTaskManager?.cancel(taskId)
}
