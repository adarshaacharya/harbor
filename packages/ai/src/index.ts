import {
  approvals,
  type Db,
  eq,
  getAgentCached,
  getDb,
  inShop,
  type Queue,
  requireShopId,
  routineRunsForTasks,
  shopRole,
  specialistAgents,
  users,
} from '@harbor/db'
import { env } from '@harbor/env'
import { type AssistantJob, agentWordsText, declinedBecause, type TaskItem, type TaskStatus } from '@harbor/shared'
import { handleChatStream } from '@mastra/ai-sdk'
import { toAISdkMessages } from '@mastra/ai-sdk/ui'
import { Mastra } from '@mastra/core'
import { Agent } from '@mastra/core/agent'
import type { MastraDBMessage } from '@mastra/core/agent/message-list'
import type { BackgroundTask } from '@mastra/core/background-tasks'
import type { MastraModelConfig } from '@mastra/core/llm'
import { RequestContext } from '@mastra/core/request-context'
import type { RetentionConfig } from '@mastra/core/storage'
import { MastraStorageExporter, Observability, SensitiveDataFilter } from '@mastra/observability'
import { PostgresStoreVNext } from '@mastra/pg'
import {
  type agentMemory,
  agentResource,
  agentThread,
  assistantMemory,
  cleanAgentMemory,
  decidePendingMemory,
  flagMemoryReview,
  lastMemoryTidy,
  pendingMemory,
  readAgentMemory,
  tidyAgentMemory,
  undoMemoryTidy,
  writeAgentMemory,
} from './agent-memory.ts'
import { architectAgent, buildable } from './agents/architect.ts'
import { ownerWords } from './agents/owner-words.ts'
import { salesAgent, salesDraftAgent } from './agents/sales-agent.ts'
import { type AssistantContext, approvalCard, shopAssistant } from './agents/shop-assistant.ts'
import { specialistToolKey } from './agents/specialists.ts'
import { ApprovalError, decideApproval } from './approvals.ts'
import { ARTIFACT_STEP_TOOL, artifactStepTool } from './artifacts/engine.ts'
import { copilotAgent, decisionsAgent } from './copilot.ts'
import { dailyUpkeepWorkflow, frequentChecksWorkflow } from './daily-upkeep.ts'
import { documentReaderAgent } from './documents.ts'
import { followUpSweeperWorkflow } from './follow-ups/sweeper.ts'
import { followUpWorkflow } from './follow-ups/workflow.ts'
import { fingerprintOf, ownerAskOf, settleOwnerAsk } from './owner-asks.ts'
import {
  photoReaderAgent,
  photoSorterAgent,
  photoTranscriberAgent,
  postPhotoReaderAgent,
  productPhotoReaderAgent,
  videoReaderAgent,
} from './photos.ts'
import { reportSummaryAgent } from './reports/summary.ts'
import { routineAgent, runRoutineWorkflow } from './routines/run.ts'
import { SHOP_SCORERS } from './scorers.ts'
import { TraceLabels } from './trace-labels.ts'
import { TraceSize } from './trace-size.ts'
import { trendsAgent, trendsSearcher } from './trends/agents.ts'
import { marketTrendsWorkflow } from './trends/workflow.ts'
import { triageChatModelWorkflow, triageJevWorkflow } from './triage/workflows.ts'
import { AiUsageExporter } from './usage.ts'

// Turns agent streams into the AI SDK UI stream for the browser's chat (useChat).
export { toAISdkStream } from '@mastra/ai-sdk'
export { agentDownload, agentFlags, copyAgentTo, freeAgentName, importAgent, readAgentFile } from './agent-files.ts'
export { ApprovalError, decideApproval } from './approvals.ts'
export {
  ConnectorError,
  type ConnectorMode,
  connectorToolKey,
  connectorToolsets,
  discoverConnector,
  maskUrl,
  modeOf,
  realUrl,
} from './connectors.ts'
export {
  DRAFT_ASKS,
  type DraftAsk,
  draftJob,
  draftTargetPlan,
  type JobDraft,
  type PostFinding,
  postFindings,
  REWRITE_MODES,
  type RewriteMode,
  rememberChat,
  rewriteDraft,
  rewritePostWords,
  suggestReply,
  summarizeChat,
  templateValues,
  translateMessage,
  writePostWords,
} from './copilot.ts'
export { callTool } from './custom-tools.ts'
export { handoverSignals } from './default-rules.ts'
export { type Embedder, embedderFor, embedQuery, embedWith, testEmbedder } from './embeddings.ts'
export { recordFeedback } from './feedback.ts'
export { type RemindResult, remindToPay } from './follow-ups/collect.ts'
export { beginFollowUp, endFollowUp, wakeFollowUp } from './follow-ups/run.ts'
export { followUpsOnEvent, followUpsOnReply } from './follow-ups/stops.ts'
export { followedSteps } from './followed-steps.ts'
export type { GoalDecision, GoalStep } from './goal-tools.ts'
export { goingInCircles } from './guardrails/loop-guard.ts'
export { addHardCases, HARD_CASES } from './hard-cases.ts'
export { chatHistory } from './history.ts'
export { explainTrace } from './inspect.ts'
export { type JobQueue, setJobQueue } from './job-queue.ts'
export { joinedReply, joinRunningReply, oneReplyAtATime, replyRunning, whileReplying } from './join-reply.ts'
export { tryLearning } from './learning-trial.ts'
export { addFromLibrary, agentTestsPass, listLibrary } from './library/index.ts'
export { type McpCaller, runAsMcpCaller, shopMcpServer } from './mcp.ts'
export { suggestProductDetails } from './product-details.ts'
export { generateReply, type ReplyInput } from './reply.ts'
export { replySource } from './reply-source.ts'
export { linesOfRules, readRules } from './rules-reader.ts'

import { shopWritingModel } from './model.ts'

export { jobStep, watchInterruptedJobs } from './agents/shop-job.ts'
export { resolveModel } from './model.ts'

/** The same database under its own name, so the logs' connections show apart in Postgres (pg_stat_activity). */
function labelled(connectionString: string, name: string) {
  const url = new URL(connectionString)
  url.searchParams.set('application_name', name)
  return url.toString()
}

/**
 * How long Mastra's growth tables are kept (cleared by `pruneAiLogs`): AI logs, scores, finished eval runs and
 * schedule history for AI_LOG_DAYS. Workflow records get longer, since a paused routine (waiting on a follow-up or an
 * approval) lives there. Chat memory is never pruned: it is what the AI remembers about customers.
 */
function logRetention(): RetentionConfig {
  const days = `${env.AI_LOG_DAYS}d` as const
  return {
    observability: {
      spans: { maxAge: days },
      metrics: { maxAge: days },
      logs: { maxAge: days },
      scores: { maxAge: days },
      feedback: { maxAge: days },
    },
    scores: { scorers: { maxAge: days } },
    experiments: { experiments: { maxAge: days } },
    schedules: { triggers: { maxAge: days } },
    workflows: { workflowSnapshot: { maxAge: `${Math.max(90, env.AI_LOG_DAYS)}d` } },
  }
}

/**
 * Clears AI logs older than the retention above, a batch at a time so live replies aren't slowed. Returns what was
 * deleted per table; `done: false` means more is left for the next run.
 */
export async function pruneAiLogs() {
  const storage = getMastra().getStorage()
  if (!storage) return []
  return storage.prune({ maxRows: 50_000, pauseMs: 50 })
}
export { AI_NOTICE_NOTE, aiNoticeLine, type SaysItsAiJudge, withAiNotice } from './ai-notice.ts'
export { recordAndSettleChat, settleAndMarkResults } from './chat-results.ts'
export { type CommentJudge, judgeCommentMeanings } from './comment-meanings.ts'
export { onDailyUpkeep, onFrequentChecks } from './daily-upkeep.ts'
export { MAX_DOCUMENT_BYTES, readDocument } from './documents.ts'
export { explainLostChats } from './lost-reasons.ts'
export { ownUploadLink } from './owner-files.ts'
export {
  draftProductFromPhotos,
  groupProductPhotos,
  MAX_PHOTO_BYTES,
  MAX_SORTED_PHOTOS,
  PhotoError,
  readPhoto,
  readVideo,
} from './photos.ts'
export { runPracticeChat } from './practice.ts'
export { reviewChat } from './quality.ts'
export { describeReturn, ReturnProblem, receiveReturn } from './returns.ts'
export { bringBack, undoChange } from './revisions.ts'
export { remindForBooking } from './routines/follow-up.ts'
export {
  addRoutineFromTemplate,
  alertMissedRoutines,
  dropRoutineSchedule,
  installRoutines,
  onRoutineFire,
  ROUTINE_DAILY_CAP,
  ROUTINE_MAX_FAILURES,
  type RoutineRunResult,
  runRoutine,
  syncRoutineSchedule,
  syncShopSchedules,
} from './routines/run.ts'
export { findTemplate, ROUTINE_TEMPLATES } from './routines/templates.ts'
export { dropOldToolRuns } from './run-once.ts'
export { putInSandbox, runInSandbox, sandboxHealth } from './sandbox.ts'
export { proposeSetup } from './setup.ts'
export { suggestSkillChecks } from './skill-checks.ts'
export {
  contactFlags,
  copySkillTo,
  flagSkillLines,
  freeSkillName,
  importSkill,
  readSkillFile,
  SkillFileError,
  skillDownload,
} from './skill-files.ts'
export { draftSkillRule } from './skill-rule.ts'
export {
  addAgentTests,
  checkAgentSteps,
  checkSkillEdit,
  createTestChat,
  createTestFromTurns,
  listTestChats,
  runAgentTests,
  runTestChats,
  runTestChatsWith,
  runTestsAfterEdits,
  runTestsFor,
  testsAfterEditsDue,
  testsMeetGoLive,
} from './test-chats.ts'
export { groupCustomerThemes } from './themes.ts'
export { handOver } from './tools.ts'
export { silentWav, transcribe, transcribeWith } from './transcribe.ts'
export {
  ASKS_FOR_PERSON_FROM,
  decideOnMessage,
  HANDOVER_FROM,
  isTrivial,
  SKIP_REPLY_BELOW,
  TRICK_FROM,
} from './triage/decide.ts'
export { decideWithJev } from './triage/jev.ts'

import { log, logger } from '@harbor/log'
import {
  JOB_AGENT_KEY,
  JOB_TIMEOUT_MS,
  jobEnded,
  jobFiles,
  jobRefused,
  jobReport,
  jobResult,
  jobStep,
  jobStepIds,
  jobSteps,
  jobTitle,
  refusalReason,
  stopJob,
} from './agents/shop-job.ts'
import { chatMemory, forgetChats as forgetChatThreads } from './chat-memory.ts'
import { type CheckChat, checkChat } from './skill-checks.ts'
import type { ReplyPhotos } from './tools.ts'

let instance: Mastra | undefined
let runsSchedules = false

/** A key check that hasn't answered by then fails, instead of leaving Settings waiting (a busy free queue). */
const CHECK_TIMEOUT_MS = 45_000

/** Checks a provider, model and key before they are saved; registered so its tiny cost is counted too. */
const modelCheckAgent = new Agent({
  id: 'model-check',
  durable: false,
  name: 'Model check',
  instructions: 'Reply with the single word OK.',
  // The model being checked; from Studio, the shop's writing model.
  model: async ({ requestContext }) => {
    const given = requestContext.get('model') as MastraModelConfig | undefined
    if (given) return given
    return shopWritingModel()
  },
  // Gateways hold the model's whole output limit against the balance; a small cap lets a low balance pass the check.
  // Room for a thinking model's reasoning before its "OK".
  defaultOptions: { modelSettings: { maxOutputTokens: 1000 } },
})

/** How long a stopping process waits for AI work in flight: a reply mid-run, memory notes still being written. */
const STOP_WAIT_MS = 20_000

/**
 * Call when the process is stopping (a deploy, a restart): replies already running finish and are saved instead of
 * being cut off, then the AI's memory notes finish writing. Each waits up to STOP_WAIT_MS.
 */
export async function stopAi() {
  if (!instance) return
  await instance.shutdown({ drainTimeout: STOP_WAIT_MS })
  await Promise.race([
    Promise.all([chatMemory.settled(), assistantMemory.settled()]),
    new Promise((done) => setTimeout(done, STOP_WAIT_MS)),
  ])
}

/**
 * Makes this process the one that fires routine schedules (the worker). Call before the first getMastra();
 * other processes only create and change schedules.
 */
export function runSchedulesHere() {
  if (instance) throw new Error('runSchedulesHere() must be called before getMastra()')
  runsSchedules = true
}

/** Mastra instance with storage in the `mastra` Postgres schema, beside the app's own tables. */
export function getMastra(): Mastra {
  if (!instance) {
    const connectionString = env.DATABASE_URL
    instance = new Mastra({
      // Background jobs of the operations agent (agents/shop-job.ts). A job starts at once or not at all ('reject'),
      // so it always runs in the request that started it, in that shop; jobs a restart cut short aren't resumed
      // (they'd run outside their shop) but ended, and the owner told (endInterruptedJobs).
      backgroundTasks: {
        enabled: true,
        backpressure: 'reject',
        globalConcurrency: 20,
        perAgentConcurrency: 20,
        defaultTimeoutMs: JOB_TIMEOUT_MS,
        untilIdleMaxIdleMs: JOB_TIMEOUT_MS + 5 * 60_000,
        recoverStaleTasksOnStart: false,
        wokenRunsEndAfterTurn: true,
        onTaskComplete: jobEnded,
        onTaskFailed: jobEnded,
        onTaskCancelled: jobEnded,
      },
      // The app's logger (@harbor/log): lines written during an AI run carry its trace id and reach Studio's Logs.
      logger,
      agents: {
        salesAgent,
        salesDraftAgent,
        shopAssistant: shopAssistant(),
        routineAgent,
        reportSummary: reportSummaryAgent,
        copilot: copilotAgent,
        trends: trendsAgent,
        'trends-searcher': trendsSearcher,
        decisions: decisionsAgent,
        modelCheck: modelCheckAgent,
        photoReader: photoReaderAgent,
        videoReader: videoReaderAgent,
        architect: architectAgent,
        documentReader: documentReaderAgent,
        photoTranscriber: photoTranscriberAgent,
        productPhotoReader: productPhotoReaderAgent,
        photoSorter: photoSorterAgent,
        postPhotoReader: postPhotoReaderAgent,
      },
      // Tools dynamic workflows call by id: every artifact step (artifacts/engine.ts).
      tools: { [ARTIFACT_STEP_TOOL]: artifactStepTool },
      workflows: {
        runRoutine: runRoutineWorkflow,
        dailyUpkeep: dailyUpkeepWorkflow,
        frequentChecks: frequentChecksWorkflow,
        followUp: followUpWorkflow,
        marketTrends: marketTrendsWorkflow,
        followUpSweeper: followUpSweeperWorkflow,
        triageJev: triageJevWorkflow,
        triageChatModel: triageChatModelWorkflow,
      },
      // The shop's scorers (scorers.ts): registered so experiment and live scores are stored with their names.
      scorers: SHOP_SCORERS,
      // Mastra's Postgres store with its newer observability domain: traces, scores, metrics and the owner's
      // feedback are stored as events in tables split by day (old days are dropped whole). It is meant for
      // low-volume production, which a shop is; a busy install can give it its own database (AI_LOG_DATABASE_URL).
      storage: new PostgresStoreVNext({
        id: 'mastra-storage',
        connectionString,
        schemaName: 'mastra',
        retention: logRetention(),
        observability: {
          connectionString: env.AI_LOG_DATABASE_URL ?? labelled(connectionString, 'harbor-ai-logs'),
          schemaName: 'mastra',
          max: 5,
        },
      }),
      // Poll for due schedules from startup (schedules are created by the server process).
      ...(runsSchedules ? { scheduler: { enabled: true } } : {}),
      // Every AI run is traced into the same Postgres (mastra schema) for the "Why?" inspector, and each model
      // call's tokens and estimated cost are kept for AI usage. Nothing leaves the server. Secrets in span data
      // are redacted.
      observability: new Observability({
        configs: {
          default: {
            serviceName: 'harbor-ai',
            exporters: [new MastraStorageExporter(), new AiUsageExporter()],
            spanOutputProcessors: [new SensitiveDataFilter(), new TraceLabels(), new TraceSize()],
            // On every trace, for Studio's filters; `test` marks practice, Studio and eval runs (see trace-labels.ts).
            requestContextKeys: ['conversationId', 'contactId', 'channel', 'userId', 'test'],
          },
        },
      }),
    })
  }
  return instance
}

/** One turn of the chat as the model sees it: the customer is the user, the business (AI or staff) the assistant. */
export type ChatTurn = { role: 'user'; content: string } | { role: 'assistant'; content: string }

/** Deletes the AI's memory threads of these chats (when their customer is deleted). */
export async function forgetChats(conversationIds: string[]) {
  const memory = await getMastra().getAgentById('sales-agent').getMemory()
  if (memory) await forgetChatThreads(memory, conversationIds)
}

const TEST_PHOTO =
  'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR4nGO44iKPFTEMLQkAjspNwWaMmEwAAAAASUVORK5CYII='

/** Shows a vision model a tiny picture to check it can read images with this key. */
export async function testPhotoModel(model: MastraModelConfig) {
  const requestContext = new RequestContext<{ model: MastraModelConfig }>()
  requestContext.set('model', model)
  const result = await getMastra()
    .getAgentById('model-check')
    .generate(
      [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'Say OK if you can see this picture.' },
            { type: 'image', image: TEST_PHOTO, mimeType: 'image/png' },
          ],
        },
      ],
      { requestContext, abortSignal: AbortSignal.timeout(CHECK_TIMEOUT_MS) },
    )
  return result.text.trim().slice(0, 100)
}

/** Sends one tiny prompt to check a provider, model and key before saving them. */
/**
 * The built-in instructions an agent reads, as text for its Instructions tab: the prompt the app writes for it
 * (with the shop's details filled in), without the owner's own words, which are shown and edited separately.
 */
export async function agentPrompt(key: string) {
  const db = getDb()
  const requestContext = new RequestContext()
  // Customer agents share the sales harness and team agents the owner harness, each speaking as itself.
  const customer = (await getAgentCached(db, key)).kind === 'customer'
  const id = customer ? 'sales-agent' : 'shop-assistant'
  if (key !== 'sales') requestContext.set('agentKey', key)
  if (!customer) {
    requestContext.set('userName', 'you')
    requestContext.set('role', 'owner')
  }
  const instructions = await getMastra().getAgentById(id).getInstructions({ requestContext })
  const text = (Array.isArray(instructions) ? instructions : [instructions])
    .map((m) => (typeof m === 'string' ? m : typeof m.content === 'string' ? m.content : ''))
    .join('\n')
  const own = agentWordsText(await getAgentCached(db, key))
  const ownerSections = [await ownerWords(db, key), own ? `Instructions from the shop owner:\n${own}` : ''].filter(
    Boolean,
  )
  return ownerSections
    .reduce((t, section) => t.replace(section, ''), text)
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export async function testModel(model: MastraModelConfig) {
  const requestContext = new RequestContext<{ model: MastraModelConfig }>()
  requestContext.set('model', model)
  const result = await getMastra()
    .getAgentById('model-check')
    .generate('Say OK', { requestContext, abortSignal: AbortSignal.timeout(CHECK_TIMEOUT_MS) })
  return result.text.trim().slice(0, 100)
}

export type CommentContext = {
  text: string
  customerName?: string
  /** The product the post is about, when the rule links one. */
  product?: { name: string; price: string; inStock: boolean; description?: string | null }
}

/**
 * Writes the one private message allowed in answer to a public comment. Runs without side effects:
 * tools that would change data only report back, as in the playground.
 */
export async function commentReply(comment: CommentContext) {
  // No chat yet, so no memory: the agent without it.
  const agent = getMastra().getAgentById('sales-draft')
  const requestContext = new RequestContext<{ test: boolean; photos: ReplyPhotos; comment: CommentContext }>()
  requestContext.set('test', true)
  requestContext.set('photos', [])
  requestContext.set('comment', comment)
  const result = await agent.generate([{ role: 'user', content: comment.text || '(no text)' }], { requestContext })
  const text = result.steps
    .map((step) => step.text?.trim())
    .filter(Boolean)
    .at(-1)
  return (text ?? result.text).trim()
}

/**
 * One message to the owner assistant from outside the app (Telegram, an outside agent). The chat itself is in its
 * memory thread, so only the new message is sent. Files are links to our storage (`ownUploadLink`), placed in the
 * sandbox by FileUploadProcessor.
 */
export type AssistantTurn =
  | ChatTurn
  | {
      role: 'user'
      content: ({ type: 'text'; text: string } | { type: 'file'; data: URL; mediaType: string; filename?: string })[]
    }

/**
 * Who is asking the owner assistant, and in which chat: each chat (an app chat by its id, or `telegram`) is its own
 * Mastra thread, so its task list and the cards it paused stay in that chat.
 */
export type AssistantAsker = AssistantContext & { chat: string }

/** The request context every owner-assistant run gets: who is asking, and which agent they talk to. */
function assistantRun(who: AssistantAsker) {
  const requestContext = new RequestContext<AssistantContext>()
  requestContext.set('userId', who.userId)
  requestContext.set('userName', who.userName)
  requestContext.set('role', who.role)
  requestContext.set('agentKey', who.agentKey ?? 'assistant')
  requestContext.set('askChat', who.chat)
  const key = who.agentKey ?? 'assistant'
  return { key, options: { requestContext, memory: memoryFor(key, who.userId, who.chat) } }
}

/**
 * A finished (or paused) owner-assistant run, for chats outside the app (Telegram): its last words, the tools it
 * used, and the tool call waiting for the owner's OK, if it paused for one.
 */
async function assistantReply(key: string, result: Awaited<ReturnType<Agent['generate']>>) {
  await cleanAgentMemory(await boundMemory(), key).catch(() => undefined)
  // Every step's words: an answer often comes before a last tool call ("the links above"), and Telegram shows only this.
  const text = result.steps
    .map((s) => s.text?.trim())
    .filter(Boolean)
    .join('\n\n')
  const calls = result.steps.flatMap((s) => s.toolCalls.map((c) => c.payload))
  // Files it shared (share-sandbox-file), sent as documents: Telegram has no file cards.
  const files = result.steps
    .flatMap((s) => s.toolResults.map((r) => r.payload))
    .filter((r) => r.toolName === 'shareSandboxFile' || r.toolName === 'share-sandbox-file')
    .map((r) => r.result as { ok?: boolean; url?: string; name?: string })
    .flatMap((r) => (r?.ok && r.url && r.name ? [{ url: r.url, name: r.name }] : []))
  const paused =
    result.finishReason === 'suspended'
      ? (result.suspendPayload as {
          toolName?: string
          args?: unknown
          suspendPayload?: { toolId?: string; title?: string; plan?: string }
        })
      : null
  // A question the agent asked (ask_question) waits for an answer: its choices become buttons.
  const asked = paused?.toolName === 'ask_question' || paused?.toolName === 'askQuestion'
  const question = asked
    ? (paused?.suspendPayload as { question?: string; options?: { label: string }[] } | undefined)
    : undefined
  // A plan the agent submitted (submit_plan) waits for the same Approve, with its steps as the card.
  const submitted = paused?.suspendPayload?.toolId === 'submit_plan' ? paused.suspendPayload : null
  const plan = Boolean(submitted)
  return {
    text: (text || result.text).trim(),
    tools: calls.map((c) => c.toolName),
    files,
    waiting:
      paused && result.runId
        ? {
            runId: result.runId,
            toolName: plan ? 'submit_plan' : (paused.toolName ?? ''),
            args: paused.args,
            plan,
            question: question
              ? { text: question.question ?? '', options: (question.options ?? []).map((o) => o.label) }
              : null,
            card: plan
              ? { title: `Plan: ${submitted?.title ?? ''}`, notes: [submitted?.plan ?? ''] }
              : await approvalCard(paused.toolName ?? '', paused.args),
          }
        : null,
  }
}

/** One turn of the owner assistant, run as the signed-in teammate. */
export async function askShopAssistant(history: AssistantTurn[], who: AssistantAsker) {
  const { key, options } = assistantRun(who)
  const result = await getMastra().getAgentById('shop-assistant').generate(history, options)
  return assistantReply(key, result)
}

const RECOVER_WITHIN_MS = 60 * 60 * 1000

/** An owner-assistant reply a restart cut short, carried on: the chat it belongs to and its reply. */
export type RecoveredReply = { meta: ChatMeta; reply: Awaited<ReturnType<typeof assistantReply>> }

/**
 * Owner-assistant replies a restart cut short, carried on from where they stopped (Mastra's durable recovery). On
 * shutdown, `stopAi()` lets replies finish; one still going is saved at its next step, between tool calls, so carrying
 * it on never runs a tool twice. (A crash saves nothing: that reply is lost, as before.) Each carries on in its own
 * shop. Only chats of these kinds: each process takes the chats it can answer (the server the app's, the worker
 * Telegram's), and a run another process already carries on is left to it.
 */
export async function recoverAssistantRuns(kinds: ChatMeta['kind'][]): Promise<RecoveredReply[]> {
  const agent = getMastra().getAgentById('shop-assistant')
  // Only fresh ones: a reply from hours ago carried on now would surprise the teammate and cost money.
  const { runs } = await agent.listActiveRuns({ fromDate: new Date(Date.now() - RECOVER_WITHIN_MS) })
  const replies: RecoveredReply[] = []
  for (const run of runs) {
    const shopId = run.resourceId?.match(/^shop:([^:]+):agent:/)?.[1]
    if (!shopId || !run.threadId) continue
    const threadId = run.threadId
    await inShop(shopId, async () => {
      const thread = await (await boundMemory()).getThreadById({ threadId })
      const meta = thread?.metadata as ChatMeta | undefined
      if (!meta || !kinds.includes(meta.kind)) return
      try {
        const { output } = await agent.recover(run.runId)
        replies.push({ meta, reply: await assistantReply(meta.agentKey, await output.getFullOutput()) })
      } catch (err) {
        log.warn(`[assistant] reply ${run.runId} not carried on:`, err)
      }
    })
  }
  return replies
}

/** The owner's Approve or Decline (with what to change) on a tool call a run paused for; the run carries on. */
export async function answerShopAssistant(
  who: AssistantAsker,
  answer: {
    runId: string
    approved: boolean
    reason?: string
    plan?: boolean
    toolCallId?: string
    /** The answer to a question the agent asked (ask_question): the run resumes with it. */
    reply?: string | string[]
  },
) {
  const { key, options } = assistantRun(who)
  await assertOwnRuns(key, who.userId, who.chat, [answer.runId])
  const agent = getMastra().getAgentById('shop-assistant')
  // The tool call the run paused on: a durable run resumes that call by its id (the app's chat sends it with the
  // answer; a Telegram button only has room for the run).
  const { runs } = await agent.listSuspendedRuns(threadOf(key, who.userId, who.chat))
  const toolCallId = answer.toolCallId ?? runs.find((r) => r.runId === answer.runId)?.toolCalls?.[0]?.toolCallId
  if (toolCallId) await openAsk(toolCallId, answer.approved)
  if (toolCallId) {
    await settleOwnerAsk(toolCallId, { status: answer.approved ? 'applying' : 'rejected', userId: who.userId })
  }
  const target = { ...options, runId: answer.runId, toolCallId }
  if (answer.reply !== undefined) return assistantReply(key, await agent.resumeGenerate(answer.reply, target))
  if (answer.plan) {
    const decision = answer.approved
      ? { action: 'approved' as const }
      : { action: 'rejected' as const, feedback: answer.reason?.trim() || undefined }
    return assistantReply(key, await agent.resumeGenerate(decision, target))
  }
  const result = answer.approved
    ? await agent.approveToolCallGenerate(target)
    : await agent.declineToolCallGenerate({ ...target, reason: declinedBecause(answer.reason) })
  return assistantReply(key, result)
}

/** The label of choice `index` in a question this teammate's chat paused on (a Telegram button only fits its number). */
export async function askedChoice(who: AssistantAsker, runId: string, index: number) {
  const key = who.agentKey ?? 'assistant'
  const { runs } = await getMastra()
    .getAgentById('shop-assistant')
    .listSuspendedRuns(threadOf(key, who.userId, who.chat))
  const payload = runs.find((r) => r.runId === runId)?.toolCalls?.[0]?.suspendPayload as
    | { options?: { label: string }[] }
    | undefined
  return payload?.options?.[index]?.label
}

/** An owner card that can't be answered any more: it expired (silence meant no) or someone already decided it. */
export class AskClosedError extends Error {}

/** Refuses an Approve on a card whose ask expired or was decided elsewhere; a Decline of one is harmless. */
async function openAsk(toolCallId: string, approving: boolean) {
  const ask = await ownerAskOf(toolCallId)
  if (!ask || ask.status === 'pending' || !approving) return
  throw new AskClosedError(
    ask.status === 'expired'
      ? 'This card expired, so nothing was done. Ask again.'
      : 'Someone already decided this one',
  )
}

/**
 * A decision on an owner card from anywhere but the chat that paused it (Today, the phone page, Telegram): the
 * teammate who asked, or an owner or admin. The paused run carries on as the teammate who asked, so the change keeps
 * their name and limits. Approving first checks the card still says the same: if the shop changed since, nothing is
 * done and the agent is told to check again.
 */
export async function decideOwnerAsk(
  db: Db,
  approvalId: string,
  decider: { id: string; name: string; role: string; money: boolean },
  decision: { approve: boolean; text?: string },
) {
  const [ask] = await db.select().from(approvals).where(eq(approvals.id, approvalId))
  if (!ask?.toolCallId || !ask.requestedByUserId) throw new ApprovalError('That one is gone')
  if (ask.status !== 'pending') throw new ApprovalError('Someone already decided this one')
  if (ask.expiresAt && ask.expiresAt < new Date()) {
    await db.update(approvals).set({ status: 'expired', decidedAt: new Date() }).where(eq(approvals.id, ask.id))
    throw new ApprovalError('This one expired, so nothing was done')
  }
  const boss = decider.role === 'owner' || decider.role === 'admin'
  if (decider.id !== ask.requestedByUserId && !boss)
    throw new ApprovalError('Only the teammate who asked, or an owner or admin, can decide this')
  if (decision.approve && ask.risk === 'high' && !decider.money)
    throw new ApprovalError('Only an owner or admin can approve money')
  const p = ask.payload as { agentKey?: string; chat?: string; toolName?: string }
  // A submitted plan resumes with an answer; every other card is a tool approval.
  const plan = p.toolName === 'submit_plan'
  const [asker] = await db
    .select({ name: users.name, role: shopRole() })
    .from(users)
    .where(eq(users.id, ask.requestedByUserId))
  if (!asker || !p.chat) throw new ApprovalError('That one is gone')
  const who: AssistantAsker = {
    userId: ask.requestedByUserId,
    userName: asker.name,
    role: asker.role ?? 'agent',
    agentKey: p.agentKey,
    chat: p.chat,
  }
  const key = p.agentKey ?? 'assistant'
  const { runs } = await getMastra()
    .getAgentById('shop-assistant')
    .listSuspendedRuns(threadOf(key, who.userId, who.chat))
  const run = runs.find((r) => r.toolCalls.some((c) => c.toolCallId === ask.toolCallId))
  if (!run) {
    // A change from a job the assistant handed off (a background task, a specialist): resume that task instead.
    const job = await jobWaitingOn(ask.toolCallId)
    if (job && !plan && p.toolName !== 'ask_question') {
      await db
        .update(approvals)
        .set({ status: decision.approve ? 'applying' : 'rejected', decidedByUserId: decider.id, decidedAt: new Date() })
        .where(eq(approvals.id, ask.id))
      await getMastra().backgroundTaskManager?.resume(
        job,
        decision.approve ? { approved: true } : { approved: false, reason: declinedBecause(decision.text) },
      )
      return decision.approve ? 'Approved' : 'Declined'
    }
    await db.update(approvals).set({ status: 'expired', decidedAt: new Date() }).where(eq(approvals.id, ask.id))
    throw new ApprovalError('This card isn’t waiting any more')
  }
  // A question is answered, not approved: the decision's text (a chosen option, or typed) resumes the run.
  if (p.toolName === 'ask_question') {
    const reply = decision.text?.trim()
    if (!reply) throw new ApprovalError('Pick or type an answer')
    await answerShopAssistant(who, { runId: run.runId, toolCallId: ask.toolCallId, approved: true, reply })
    await db.update(approvals).set({ decidedByUserId: decider.id }).where(eq(approvals.id, ask.id))
    return 'Answered'
  }
  if (decision.approve && !plan) {
    const call = run.toolCalls.find((c) => c.toolCallId === ask.toolCallId)
    const fresh = await approvalCard(call?.toolName ?? '', call?.args)
    if (fresh && ask.fingerprint && fingerprintOf(fresh) !== ask.fingerprint) {
      await answerShopAssistant(who, {
        runId: run.runId,
        toolCallId: ask.toolCallId,
        approved: false,
        reason: 'The shop changed since this card was made, so nothing was done. Check again and ask again.',
      })
      await db
        .update(approvals)
        .set({ status: 'failed', error: 'Changed since you saw it', decidedByUserId: decider.id })
        .where(eq(approvals.id, ask.id))
      throw new ApprovalError('Changed since you saw it, so nothing was done. The AI will check again.')
    }
  }
  await answerShopAssistant(who, {
    runId: run.runId,
    toolCallId: ask.toolCallId,
    approved: decision.approve,
    reason: decision.text,
    plan,
  })
  // The answer above recorded who asked; this records who decided.
  await db.update(approvals).set({ decidedByUserId: decider.id }).where(eq(approvals.id, ask.id))
  return decision.approve ? 'Approved' : 'Declined'
}

/** A decision on any ask: a customer-chat ask runs here, an owner card resumes its paused run. */
export async function decideAsk(
  db: Db,
  queue: Queue,
  approvalId: string,
  decider: { id: string; name: string; role: string; money: boolean },
  decision: { approve: boolean; text?: string },
) {
  const [ask] = await db.select({ source: approvals.source }).from(approvals).where(eq(approvals.id, approvalId))
  if (!ask) throw new ApprovalError('That one is gone')
  return ask.source === 'chat'
    ? decideApproval(db, queue, approvalId, decider, decision)
    : decideOwnerAsk(db, approvalId, decider, decision)
}

/**
 * The assistant chat in the app, through Mastra's chat handler: it streams AI SDK UI messages and, when a
 * connector tool on "Ask me" paused for approval, resumes the run from the owner’s Approve or Decline; a plan
 * (submit_plan) resumes with the owner’s Approve or what to change.
 */
/**
 * The memory an owner chat reads and writes: that agent's note in this shop, in a thread of the teammate's own, so
 * the runs it pauses (cards, plans) are theirs to answer and no one else's.
 */
const chatThread = (agentKey: string, userId: string, chat: string) => agentThread(agentKey, `chat:${userId}:${chat}`)

/** Chats outside the app have a fixed name, so no title is written for them. */
const FIXED_TITLES: Record<string, string> = { telegram: 'Telegram', mcp: 'Outside agents', eval: 'Eval' }

/**
 * What every owner chat's thread carries, so chats are found straight from memory (Mastra keeps each one's title and
 * when it was last used): History lists a teammate's app chats, and the Agents page counts questions.
 */
export type ChatMeta = {
  kind: 'app' | 'telegram' | 'mcp' | 'eval'
  shopId: string
  userId: string
  agentKey: string
  chatId: string
}
/** `pinned`: the teammate keeps it at the top of their chats. */
export type AppChatMeta = ChatMeta & { kind: 'app'; pinned?: boolean }

/** An eval's own chats: `eval`, or `eval:<eval>:<case>` for a fresh thread per case. */
const isEvalChat = (chat: string) => chat === 'eval' || chat.startsWith('eval:')

const memoryFor = (agentKey: string, userId: string, chat: string) => {
  const kind: ChatMeta['kind'] = isEvalChat(chat) ? 'eval' : chat in FIXED_TITLES ? (chat as ChatMeta['kind']) : 'app'
  const title = kind === 'eval' ? FIXED_TITLES.eval : FIXED_TITLES[chat]
  const metadata: ChatMeta = {
    kind,
    shopId: requireShopId(),
    userId,
    agentKey,
    chatId: chat,
  }
  return { thread: { id: chatThread(agentKey, userId, chat), title, metadata }, resource: agentResource(agentKey) }
}

/** The same chat thread, as Mastra's run listings take it. */
const threadOf = (agentKey: string, userId: string, chat: string) => ({
  threadId: chatThread(agentKey, userId, chat),
  resourceId: agentResource(agentKey),
})

type ChatOf = { userId: string; agentKey?: string; chat: string }

/** A teammate's app chat, as History lists it. */
export type AppChat = { id: string; agentKey: string; title: string; updatedAt: Date; pinned: boolean }

/**
 * App chats in this shop, last used first, from their memory threads: a teammate's own (`userId`), with one agent
 * (`agentKey`), used before `before` or since `since`. Reads pages of threads until it has `limit`.
 */
export async function listAppChats(find: {
  userId?: string
  agentKey?: string
  /** Only pinned chats. */
  pinned?: true
  before?: Date
  since?: Date
  limit: number
}): Promise<AppChat[]> {
  const memory = await boundMemory()
  const metadata: Partial<AppChatMeta> = { kind: 'app', shopId: requireShopId() }
  if (find.userId) metadata.userId = find.userId
  if (find.agentKey) metadata.agentKey = find.agentKey
  if (find.pinned) metadata.pinned = true
  const found: AppChat[] = []
  for (let page = 0; found.length < find.limit; page++) {
    const { threads, hasMore } = await memory.listThreads({
      filter: { metadata },
      orderBy: { field: 'updatedAt', direction: 'DESC' },
      perPage: 100,
      page,
    })
    for (const t of threads) {
      const meta = t.metadata as AppChatMeta
      const at = new Date(t.updatedAt)
      if (find.since && at < find.since) return found
      if (find.before && at >= find.before) continue
      found.push({
        id: meta.chatId,
        agentKey: meta.agentKey,
        title: t.title ?? '',
        updatedAt: at,
        pinned: meta.pinned === true,
      })
      if (found.length === find.limit) break
    }
    if (!hasMore) break
  }
  return found
}

/** One of the teammate's app chats, by the id the app gave it; null if it isn't theirs (or doesn't exist). */
export async function findAppChat(userId: string, chatId: string) {
  const { threads } = await (await boundMemory()).listThreads({
    filter: { metadata: { kind: 'app', shopId: requireShopId(), userId, chatId } },
    perPage: 1,
  })
  return (threads[0]?.metadata as AppChatMeta | undefined) ?? null
}

/**
 * How many questions teammates asked an agent since `since`, in any chat (app, Telegram, outside agents; not evals):
 * the user messages of its chats used since then.
 */
export async function questionsAsked(agentKey: string, since: Date) {
  const memory = await boundMemory()
  const threadIds: string[] = []
  for (let page = 0; ; page++) {
    const { threads, hasMore } = await memory.listThreads({
      filter: { metadata: { shopId: requireShopId(), agentKey } },
      orderBy: { field: 'updatedAt', direction: 'DESC' },
      perPage: 100,
      page,
    })
    const recent = threads.filter((t) => new Date(t.updatedAt) >= since)
    threadIds.push(...recent.filter((t) => (t.metadata as ChatMeta).kind !== 'eval').map((t) => t.id))
    if (!hasMore || recent.length < threads.length) break
  }
  if (!threadIds.length) return 0
  const store = await memory.storage.getStore('memory')
  const { messages } = (await store?.listMessages({
    threadId: threadIds,
    filter: { dateRange: { start: since } },
    perPage: false,
  })) ?? { messages: [] }
  return messages.filter((m) => m.role === 'user').length
}

/** A reply that carried on after a card is saved as a new message: shown joined, as it streamed. */
const joinReplies = <M extends { role: string; parts: unknown[] }>(list: M[]) =>
  list.reduce<M[]>((all, m) => {
    const last = all.at(-1)
    if (last?.role === 'assistant' && m.role === 'assistant')
      all[all.length - 1] = { ...last, parts: [...last.parts, ...m.parts] }
    else all.push(m)
    return all
  }, [])

/** An owner chat as the app shows it, from its memory thread: cards and plans still waiting come back with their buttons. */
/** The background jobs the assistant handed off from one of a teammate's chats, newest first (agents/shop-job.ts). */
export async function assistantJobs(who: ChatOf): Promise<AssistantJob[]> {
  const manager = getMastra().backgroundTaskManager
  if (!manager) return []
  const { threadId } = threadOf(who.agentKey ?? 'assistant', who.userId, who.chat)
  const { tasks } = await manager.listTasks({ threadId, agentId: 'shop-assistant' })
  return tasks
    .filter((t) => t.toolName.includes(JOB_AGENT_KEY))
    .map((t) => ({
      id: t.id,
      toolCallId: t.toolCallId,
      status: jobRefused(t) ? 'not_started' : (t.status as AssistantJob['status']),
      job: jobTitle(t.args),
      startedAt: (t.startedAt ?? t.createdAt)?.toISOString() ?? null,
      endedAt: t.completedAt?.toISOString() ?? null,
      result: jobRefused(t)
        ? refusalReason(t)
        : t.status === 'completed'
          ? jobResult(t)
          : t.status === 'cancelled'
            ? 'Stopped before it finished'
            : (t.error?.message ?? null),
      report: t.status === 'completed' && !jobRefused(t) ? jobReport(t) : null,
      steps: jobSteps(t),
      stepIds: jobStepIds(t),
      files: jobFiles(t),
    }))
    .sort((a, b) => (b.startedAt ?? '').localeCompare(a.startedAt ?? ''))
}

const firstLine = (text: string | null | undefined) =>
  text
    ?.split('\n')
    .map((l) => l.replace(/^[#*\-\s]+|\*\*/g, '').trim())
    .find(Boolean) ?? null

/** A specialist's answer from its background task: the subagent's text. */
const teamAnswer = (t: BackgroundTask) => String((t.result as { text?: string } | undefined)?.text ?? '').trim() || null

/**
 * The change a paused background task waits on: a specialist's change pauses its hand-off, and Mastra keeps the
 * change (its tool and input) on the task, so the owner gets its card in the chat that handed it off.
 */
/** The shop's background job paused on this tool call, if one is (its id, for resuming it). */
async function jobWaitingOn(toolCallId: string) {
  const manager = getMastra().backgroundTaskManager
  if (!manager) return undefined
  const shop = `shop:${requireShopId()}:agent:`
  const { tasks } = await manager.listTasks({
    agentId: 'shop-assistant',
    fromDate: new Date(Date.now() - 7 * 86_400_000),
    perPage: 100,
  })
  const waiting = tasks.find(
    (t) =>
      t.status === 'suspended' &&
      t.resourceId?.startsWith(shop) &&
      (t as { suspendPayload?: { requireToolApproval?: { toolCallId?: string } } }).suspendPayload?.requireToolApproval
        ?.toolCallId === toolCallId,
  )
  return waiting?.id
}

async function waitingChange(t: BackgroundTask) {
  const pause = (t as { suspendPayload?: { requireToolApproval?: { toolName?: string; args?: unknown } } })
    .suspendPayload?.requireToolApproval
  if (!pause?.toolName) return undefined
  return (await approvalCard(pause.toolName, pause.args).catch(() => null)) ?? { title: 'A change waits for your OK' }
}

/** Longer than any routine run takes: one still "running" after this was cut off. */
const ROUTINE_RUN_STALE_MS = 3 * 60 * 60_000

/** A job's state, for the chat list's marks and its card. */
const jobStatus = (status: AssistantJob['status']): TaskStatus =>
  status === 'pending' || status === 'running'
    ? 'running'
    : status === 'suspended'
      ? 'needs'
      : status === 'completed'
        ? 'done'
        : 'stopped'

/**
 * The background jobs this teammate handed off in any of their chats with the shop's agents (marked in the chat list,
 * carded in their chat), and the shop's routine runs, from the last week (plus anything still running or waiting
 * on the owner).
 */
export async function teammateTasks(userId: string): Promise<TaskItem[]> {
  const db = getDb()
  const shop = `shop:${requireShopId()}:agent:`
  const manager = getMastra().backgroundTaskManager
  const since = new Date(Date.now() - 7 * 86_400_000)
  const { tasks } = manager
    ? await manager.listTasks({ agentId: 'shop-assistant', fromDate: since, orderDirection: 'desc', perPage: 100 })
    : { tasks: [] }
  // A hand-off to the team runs as `agent-team_<key>`: back to the agent it names.
  const team = new Map((await specialistAgents(db)).map((a) => [`agent-${specialistToolKey(a.key)}`, a.key]))
  const mine = (t: BackgroundTask) => {
    if (!t.resourceId?.startsWith(shop) || !t.threadId) return null
    const isJob = t.toolName.includes(JOB_AGENT_KEY)
    const specialist = team.get(t.toolName)
    if (!isJob && !specialist) return null
    const chats = `${t.resourceId}:chat:${userId}:`
    if (!t.threadId.startsWith(chats)) return null
    return { chatId: t.threadId.slice(chats.length), specialist, lead: t.resourceId.slice(shop.length) }
  }
  const jobs: TaskItem[] = await Promise.all(
    tasks.flatMap((t) => {
      const who = mine(t)
      if (!who) return []
      const { chatId, specialist } = who
      const refused = !specialist && jobRefused(t)
      const status: TaskStatus = refused ? 'stopped' : jobStatus(t.status as AssistantJob['status'])
      // A specialist's answer is its text; a job's is its report_job (shop-job.ts).
      const text = specialist ? teamAnswer(t) : null
      return [
        (async (): Promise<TaskItem> => ({
          id: `job:${t.id}`,
          kind: specialist ? 'team' : 'job',
          title: jobTitle(t.args),
          agentKey: specialist ?? who.lead,
          status,
          // The start checks' reason is written for the agent; the owner gets its first part.
          line: refused
            ? `Not started: ${(refusalReason(t) || 'the job limit or AI budget').split(/[;.]/)[0]?.trim()}`
            : t.status === 'completed'
              ? specialist
                ? firstLine(text)
                : jobResult(t)
              : t.status === 'cancelled'
                ? 'Stopped before it finished'
                : t.status === 'suspended'
                  ? 'Waiting for your OK on a change'
                  : (t.error?.message ?? null),
          problem: !refused && (t.status === 'failed' || t.status === 'timed_out'),
          startedAt: (t.startedAt ?? t.createdAt).toISOString(),
          endedAt: t.completedAt?.toISOString() ?? null,
          from:
            chatId in FIXED_TITLES
              ? { label: FIXED_TITLES[chatId] ?? 'Chat', href: '/assistant' }
              : { label: 'Your chat', href: `/assistant/${chatId}` },
          report: t.status === 'completed' && !refused ? (specialist ? text : jobReport(t)) : null,
          files: jobFiles(t),
          steps: jobSteps(t),
          approval: t.status === 'suspended' ? await waitingChange(t) : undefined,
          chatId,
          jobId: t.id,
          toolCallId: t.toolCallId,
        }))(),
      ]
    }),
  )
  // A run still "running" hours later was cut off with its worker (a restart): it isn't working any more.
  const stale = Date.now() - ROUTINE_RUN_STALE_MS
  const runs: TaskItem[] = (await routineRunsForTasks(db)).map((r) => {
    const lost = r.status === 'running' && r.startedAt.getTime() < stale
    const failed = lost || r.status === 'failed'
    return {
      id: `run:${r.id}`,
      kind: 'routine',
      title: r.name,
      agentKey: r.agentKey,
      status: failed
        ? 'stopped'
        : r.status === 'running'
          ? 'running'
          : r.outcome === 'needs_you' && !r.seenAt
            ? 'needs'
            : 'done',
      line: lost
        ? 'It didn’t finish'
        : r.status === 'failed'
          ? (r.error ?? 'It stopped with an error')
          : firstLine(r.report),
      problem: failed,
      unread: Boolean(r.outcome) && !r.seenAt,
      startedAt: r.startedAt.toISOString(),
      endedAt: r.finishedAt?.toISOString() ?? null,
      from: { label: 'Routine', href: `/routines/${r.routineId}` },
      report: r.report || null,
      files: [],
      steps: 0,
      routineId: r.routineId,
      runId: r.id,
    }
  })
  return [...jobs, ...runs].sort((a, b) => b.startedAt.localeCompare(a.startedAt))
}

/**
 * The owner's answer to a change a background task waits on (a specialist's, paused in its chat): Mastra resumes that
 * task with it, and the specialist carries on (the change runs) or hears what to change. Only this teammate's own
 * tasks, and only while one waits. False when there is nothing to answer.
 */
export async function answerTask(userId: string, taskId: string, answer: { approved: boolean; reason?: string }) {
  const manager = getMastra().backgroundTaskManager
  const task = (await teammateTasks(userId)).find((t) => t.jobId === taskId && t.status === 'needs')
  if (!manager || !task) return false
  // Its ask on Today is decided too, so it doesn't wait there after.
  const paused = (await manager.getTask(taskId)) as {
    suspendPayload?: { requireToolApproval?: { toolCallId?: string } }
  }
  const toolCallId = paused?.suspendPayload?.requireToolApproval?.toolCallId
  if (toolCallId) await settleOwnerAsk(toolCallId, { status: answer.approved ? 'applying' : 'rejected', userId })
  await manager.resume(taskId, answer.approved ? { approved: true } : { approved: false, reason: answer.reason ?? '' })
  return true
}

/** Stops a job, if it is one this teammate's chat started. */
export async function stopAssistantJob(who: ChatOf, jobId: string) {
  if (!(await assistantJobs(who)).some((j) => j.id === jobId)) return false
  await stopJob(jobId)
  return true
}

/** Mastra's live events for one chat's background jobs (started, running, done…), until `signal` aborts. */
export function assistantJobEvents(who: ChatOf, signal: AbortSignal) {
  const manager = getMastra().backgroundTaskManager
  if (!manager) return null
  const thread = threadOf(who.agentKey ?? 'assistant', who.userId, who.chat)
  return manager.stream({ ...thread, abortSignal: signal })
}

/** What the chat list hears while open: a step one of this teammate's running jobs took, or that something changed. */
export type TaskEvent = { type: 'step'; toolCallId: string; tool: string } | { type: 'change' }

/**
 * Live events for this teammate's chat list, from every agent they chat with: each step their own running jobs take
 * (the tool it called), and a `change` whenever any task starts, waits, ends or is stopped, so the list refreshes at
 * once instead of on its next poll. Other teammates' jobs send changes only, never their steps.
 */
export function teammateTaskEvents(userId: string, signal: AbortSignal): ReadableStream<TaskEvent> | null {
  const manager = getMastra().backgroundTaskManager
  if (!manager) return null
  const shopId = requireShopId()
  return new ReadableStream<TaskEvent>({
    async start(controller) {
      const db = getDb()
      // The hand-offs this teammate's jobs started from, refreshed when a task changes.
      let mine = new Set<string>()
      const refresh = async () => {
        mine = new Set(
          (await inShop(shopId, () => teammateTasks(userId))).flatMap((t) =>
            t.status === 'running' && t.toolCallId ? [t.toolCallId] : [],
          ),
        )
      }
      await refresh()
      const leads = (await inShop(shopId, () => specialistAgents(db))).map((a) => a.key)
      const resources = [...new Set(['assistant', ...leads])].map((key) => inShop(shopId, () => agentResource(key)))
      const send = (event: TaskEvent) => {
        if (!signal.aborted) controller.enqueue(event)
      }
      await Promise.all(
        resources.map(async (resource) => {
          const reader = manager.stream({ resourceId: await resource, abortSignal: signal }).getReader()
          try {
            for (;;) {
              const { value, done } = await reader.read()
              if (done || signal.aborted) break
              // A running job's output (every word it writes) carries its steps; only its starts and ends are changes.
              if (value.type === 'background-task-output') {
                const step = jobStep(value)
                if (step && mine.has(step.toolCallId))
                  send({ type: 'step', toolCallId: step.toolCallId, tool: step.tool })
                continue
              }
              await refresh().catch(() => undefined)
              send({ type: 'change' })
            }
          } finally {
            reader.releaseLock()
          }
        }),
      )
      if (!signal.aborted) controller.close()
    },
  })
}

export async function assistantChatMessages(who: ChatOf) {
  const memory = await boundMemory()
  const thread = threadOf(who.agentKey ?? 'assistant', who.userId, who.chat)
  if (!(await memory.getThreadById({ threadId: thread.threadId }))) return []
  const { messages } = await memory.recall({ ...thread, perPage: false })
  return joinReplies(toAISdkMessages(messages, { version: 'v7' }).filter((m) => m.role !== 'system'))
}

/** Deletes a chat: its memory thread. */
/** Pins a chat to the top of the teammate's chats, or unpins it (a field on its memory thread). */
export async function pinAssistantChat(who: ChatOf, pinned: boolean) {
  const memory = await boundMemory()
  const { threadId } = threadOf(who.agentKey ?? 'assistant', who.userId, who.chat)
  const thread = await memory.getThreadById({ threadId })
  if (!thread) return
  // Mastra merges the metadata it's given into the thread's.
  await memory.updateThread({ id: threadId, title: thread.title ?? '', metadata: { pinned } })
}

/**
 * Writes a finished chat straight to memory, with no model: for browser tests that need a real chat on the server
 * (its stored tool calls), e.g. saving a report from it. Skips memory's own save, so nothing is embedded.
 */
export async function seedAssistantChat(who: ChatOf, title: string, messages: MastraDBMessage[]) {
  const memory = await boundMemory()
  const { thread, resource } = memoryFor(who.agentKey ?? 'assistant', who.userId, who.chat)
  const now = new Date()
  await memory.saveThread({
    thread: { id: thread.id, resourceId: resource, title, metadata: thread.metadata, createdAt: now, updatedAt: now },
  })
  const store = await memory.storage.getStore('memory')
  await store?.saveMessages({ messages: messages.map((m) => ({ ...m, threadId: thread.id, resourceId: resource })) })
}

export async function forgetAssistantChat(who: ChatOf) {
  const { threadId } = threadOf(who.agentKey ?? 'assistant', who.userId, who.chat)
  await (await boundMemory()).deleteThread(threadId)
}

export class NotYourRunError extends Error {
  constructor() {
    super('That request is no longer waiting. Ask again.')
  }
}

/**
 * Checks that every paused run a reply would carry on belongs to this chat of this teammate. Runs that aren't
 * paused any more are left alone: Mastra skips them.
 */
async function assertOwnRuns(agentKey: string, userId: string, chat: string, runIds: string[]) {
  if (runIds.length === 0) return
  const { runs } = await getMastra()
    .getAgentById('shop-assistant')
    .listSuspendedRuns({ resourceId: agentResource(agentKey) })
  const mine = chatThread(agentKey, userId, chat)
  for (const id of runIds) {
    const run = runs.find((r) => r.runId === id)
    if (run && run.threadId !== mine) throw new NotYourRunError()
  }
}

/** Whether a run this teammate's chat paused still waits for them (for the reminder on their phone). */
export async function askIsWaiting(who: { userId: string; agentKey?: string; chat: string }, runId: string) {
  const key = who.agentKey ?? 'assistant'
  const { runs } = await getMastra()
    .getAgentById('shop-assistant')
    .listSuspendedRuns(threadOf(key, who.userId, who.chat))
  return runs.some((r) => r.runId === runId)
}

/** The Approve and Decline answers in the chat: the paused run each carries on, and the tool call it answers. */
function answersIn(messages: { role: string; parts?: unknown[] }[]) {
  return messages.flatMap((m) =>
    m.role !== 'assistant'
      ? []
      : (m.parts ?? []).flatMap((p) => {
          const part = p as { state?: string; approval?: { id?: string; approved?: boolean } }
          const id = part.state === 'approval-responded' ? part.approval?.id : undefined
          if (!id?.includes('::')) return []
          const at = id.lastIndexOf('::')
          return [{ runId: id.slice(0, at), toolCallId: id.slice(at + 2), approved: part.approval?.approved === true }]
        }),
  )
}

/** The paused runs an Approve, Decline or plan answer in the chat would carry on (Mastra's `<runId>::<toolCallId>`). */
const runsAnswered = (messages: { role: string; parts?: unknown[] }[]) => answersIn(messages).map((a) => a.runId)

export async function streamShopAssistantChat(
  messages: Parameters<typeof handleChatStream>[0]['params']['messages'],
  who: AssistantAsker,
  trigger?: 'submit-message' | 'regenerate-message',
  /**
   * The owner's answer to a plan the run paused on (Approve, or what to change). A question the agent asked
   * (ask_question) is answered by the owner's next message instead: the run resumes on its own (autoResumeSuspendedTools).
   */
  resume?: { runId: string; resumeData: { action: 'approved' | 'rejected'; feedback?: string } },
) {
  const answered = runsAnswered(messages as { role: string; parts?: unknown[] }[])
  const requestContext = new RequestContext<AssistantContext>()
  requestContext.set('userId', who.userId)
  requestContext.set('userName', who.userName)
  requestContext.set('role', who.role)
  requestContext.set('agentKey', who.agentKey ?? 'assistant')
  requestContext.set('askChat', who.chat)
  // The shop's connected services, whose "ask first" cards this chat answers.
  requestContext.set('connectors', true)
  // Only the teammate whose chat paused a run may answer it.
  await assertOwnRuns(who.agentKey ?? 'assistant', who.userId, who.chat, [
    ...(resume ? [resume.runId] : []),
    ...answered,
  ])
  // Each card answered here: refused when it expired or was decided elsewhere, else recorded on its ask.
  // Only answers to runs still paused are new: earlier ones stay in the chat's history.
  const answers = answersIn(messages as { role: string; parts?: unknown[] }[])
  const paused = answers.length
    ? new Set(
        (
          await getMastra()
            .getAgentById('shop-assistant')
            .listSuspendedRuns({ resourceId: agentResource(who.agentKey ?? 'assistant') })
        ).runs.map((r) => r.runId),
      )
    : new Set<string>()
  for (const a of answers.filter((x) => paused.has(x.runId))) {
    const ask = await ownerAskOf(a.toolCallId)
    if (ask?.status !== 'pending') {
      if (ask) await openAsk(a.toolCallId, a.approved)
      continue
    }
    await settleOwnerAsk(a.toolCallId, { status: a.approved ? 'applying' : 'rejected', userId: who.userId })
  }
  // The run this reply streams: a paused one it carries on, else a new one. The chat reconnects to it by this id.
  const runId = resume?.runId ?? answered.at(-1) ?? crypto.randomUUID()
  // Tidy what the last chat saved before this one reads it.
  await cleanAgentMemory(await boundMemory(), who.agentKey ?? 'assistant').catch(() => undefined)
  const stream = await handleChatStream({
    mastra: getMastra(),
    agentId: 'shop-assistant',
    version: 'v7',
    sendReasoning: true,
    params: {
      messages,
      trigger,
      ...resume,
      runId,
      // End the stream when the run pauses for the owner's OK (a card), like a plain agent does; the durable
      // default keeps it open until the answer, which leaves the chat busy. Resuming opens a new stream.
      closeOnSuspend: true,
      requestContext,
      memory: memoryFor(who.agentKey ?? 'assistant', who.userId, who.chat),
    },
  })
  return {
    stream: stream.pipeThrough(
      new TransformStream({ transform: async (part, out) => out.enqueue(await withChangeCard(part)) }),
    ),
    runId,
  }
}

/**
 * A specialist's change pauses the operations agent's hand-off, and Mastra sends the change's raw input with it
 * (its card is only made for the agent's own tools). This puts the owner's card in its place, so a specialist's
 * change reads like any other. Other stream parts pass through.
 */
export async function withChangeCard<T>(part: T): Promise<T> {
  const p = part as { type?: string; data?: { toolName?: string; args?: unknown } }
  const args = p.data?.args as { title?: unknown } | undefined
  if (p.type !== 'data-tool-call-approval' || !p.data?.toolName || typeof args?.title === 'string') return part
  const card = await approvalCard(p.data.toolName, p.data.args).catch(() => null)
  return card ? ({ ...p, data: { ...p.data, args: card } } as T) : part
}

/**
 * A reply still being written, from the start, then live as it continues: for a chat reopened or reloaded
 * mid-reply. Mastra keeps a run's events until shortly after it ends.
 */
export async function observeShopAssistantChat(runId: string) {
  const { output } = await getMastra().getAgentById('shop-assistant').observe(runId)
  return output
}

/** Stops a reply being written (the chat's Stop): closing the stream alone no longer ends a durable run. */
export function stopShopAssistantChat(runId: string) {
  return getMastra().getAgentById('shop-assistant').abortRunStream(runId)
}

/**
 * A message the teammate sends while the assistant is still replying ("also check last month"): the running reply
 * takes it in and the model reads it at its next step (Mastra's `sendMessage`). False when no reply is running on
 * this chat any more; the chat then sends it as a new message.
 */
export async function addToShopAssistantReply(who: AssistantAsker, text: string) {
  const { thread, resource } = memoryFor(who.agentKey ?? 'assistant', who.userId, who.chat)
  const sent = getMastra()
    .getAgentById('shop-assistant')
    .sendMessage(text, { resourceId: resource, threadId: thread.id, ifIdle: { behavior: 'discard' } })
  return (await sent.accepted).action === 'deliver'
}

/**
 * The settings playground, streamed. Tools that would change data only report what they would do. Photos the
 * AI picks are filled in as it runs, for the route to send once the stream ends.
 */
export async function streamTestReply(history: ChatTurn[], agentKey?: string) {
  const requestContext = new RequestContext<{
    test: boolean
    photos: ReplyPhotos
    chat: CheckChat
    agentKey: string
  }>()
  // Speaking as one of the shop's customer agents (its words, tools and skills), e.g. from the builder.
  if (agentKey) requestContext.set('agentKey', agentKey)
  const photos: ReplyPhotos = []
  requestContext.set('test', true)
  requestContext.set('photos', photos)
  // For skill checks: the chat isn't in the messages table.
  requestContext.set('chat', checkChat(history))
  const stream = await getMastra().getAgentById('sales-draft').stream(history, { requestContext })
  return { stream, photos }
}

/**
 * The Agent Architect building one agent the owner made, streamed. It reads the draft itself each turn, so it gets
 * the chat's words only; undefined when that agent can't be built here (a built-in one, or none).
 */
export async function streamArchitect(agentKey: string, history: ChatTurn[]) {
  if (!(await buildable(agentKey))) return undefined
  const requestContext = new RequestContext<{ buildingAgent: string }>()
  requestContext.set('buildingAgent', agentKey)
  return getMastra().getAgentById('agent-architect').stream(history, { requestContext })
}

/** An agent's memory for its Memory tab, read and changed through Mastra inside the current shop. */
// Mastra gives the memory its storage when an agent hands it out, so it's always taken from the registered agent.
const boundMemory = async () => (await getMastra().getAgentById('shop-assistant').getMemory()) as typeof agentMemory
export const agentNote = {
  read: async (agentKey: string) => readAgentMemory(await boundMemory(), agentKey),
  write: async (agentKey: string, note: string) => writeAgentMemory(await boundMemory(), agentKey, note),
  lastTidy: async (agentKey: string) => lastMemoryTidy(await boundMemory(), agentKey),
  undoTidy: async (agentKey: string) => undoMemoryTidy(await boundMemory(), agentKey),
  tidy: async (agentKey: string) => tidyAgentMemory(await boundMemory(), agentKey),
  /** It read outside words: what it writes next waits for the owner's OK. */
  flagReview: async (agentKey: string) => flagMemoryReview(await boundMemory(), agentKey),
  pending: async (agentKey: string) => pendingMemory(await boundMemory(), agentKey),
  decide: async (agentKey: string, id: string, keep: boolean) =>
    decidePendingMemory(await boundMemory(), agentKey, id, keep),
}
export { orderActions } from './actions/orders.ts'
export { reportActions } from './actions/reports.ts'
export { assistantToolNames } from './agents/shop-assistant.ts'
export { answerFromChat, artifactStepMessage, choicesAsText } from './artifacts/chat.ts'
export { draftNewArtifact, skillWords } from './artifacts/create.ts'
export { type ArtifactDraft, draftArtifact } from './artifacts/draft.ts'
export {
  ArtifactProblem,
  answerArtifact,
  artifactCard,
  compileArtifact,
  leaveArtifact,
  startArtifact,
} from './artifacts/engine.ts'
export { ARTIFACT_TEMPLATES } from './artifacts/templates.ts'
export { type ChangeTool, isChangeTool } from './change-tool.ts'
export { queueReportRun, runReport } from './reports/run.ts'
export { setReportSchedule } from './reports/schedule.ts'
export { setTrendsModel } from './trends/agents.ts'
export { pageText, type SearchBackend, setSearchBackend } from './trends/search.ts'
export { answerMarketPlan, startMarketReport } from './trends/start.ts'
export { checkReport } from './trends/workflow.ts'
