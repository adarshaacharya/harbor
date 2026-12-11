import {
  agentOverLimit,
  aiLimitCached,
  and,
  eq,
  getAgentCached,
  getAiSettingsCached,
  getDb,
  getWorkspace,
  gt,
  gte,
  inShop,
  installedTemplates,
  markTemplatesInstalled,
  notifications,
  notifyTeam,
  reports,
  requireShopId,
  routineRuns,
  routines,
  sql,
  telegramBots,
} from '@harbor/db'
import { emailConfigured } from '@harbor/env'
import { log } from '@harbor/log'
import {
  ROUTINE_MAX_TRIGGERS,
  ROUTINE_RUN_STUCK_MS,
  type RoutineEvent,
  type RoutineOutcome,
  type RoutineRunItem,
  type RoutineRunJob,
  type RoutineTemplate,
  type RoutineToolset,
  routineCron,
} from '@harbor/shared'
import { Agent } from '@mastra/core/agent'
import { RequestContext } from '@mastra/core/request-context'
import { createTool } from '@mastra/core/tools'
import { createStep, createWorkflow } from '@mastra/core/workflows'
import { z } from 'zod'
import { AGENT_MEMORY_RULES, agentMemory, agentResource, agentThread, cleanAgentMemory } from '../agent-memory.ts'
import { agentOf, ownerWords, whoYouAre } from '../agents/owner-words.ts'
import { assistantTools } from '../agents/shop-assistant.ts'
import { queryShopData, shopDataGuide } from '../agents/shop-data.ts'
import { competitorTools } from '../competitor-tools.ts'
import { connectorToolsets } from '../connectors.ts'
import { CurrentTime } from '../current-time.ts'
import { ownerCustomTools } from '../custom-tools.ts'
import { resolveModel } from '../model.ts'
import { playbookSkills } from '../playbooks.ts'
import { routinePostTools } from '../post-tools.ts'
import { pricingTools } from '../pricing-tools.ts'
import { purchaseOrderTools } from '../purchase-order-tools.ts'
import { ReplyLanguage } from '../reply-language.ts'
import { runScheduledReport } from '../reports/schedule.ts'
import { copyToSandbox, readPhoto, shareSandboxFile, shopWorkspace } from '../sandbox.ts'
import { TaskCostCap } from '../task-cost.ts'
import { trendsTools } from '../trends/tools.ts'
import { type BriefButton, buildBrief } from './brief.ts'
import { startFollowUp } from './follow-up.ts'
import { ROUTINE_MAX_BLOCKS, routineAsksFor } from './guard.ts'
import { learningTools } from './learning-tools.ts'
import { outreachTools, teamTools } from './team-tools.ts'
import { ROUTINE_TEMPLATES } from './templates.ts'

type Routine = typeof routines.$inferSelect
type Action = RoutineRunItem['actions'][number]
type Outcome = { needsAttention?: boolean; report?: string }

/** Runs a shop may start in 24 hours, so a misconfigured routine cannot burn through the AI budget. */
export const ROUTINE_DAILY_CAP = 48
/** Failed runs in a row before a routine switches itself off. */
export const ROUTINE_MAX_FAILURES = 3

const TOOLSETS: Record<RoutineToolset, Record<string, unknown>> = {
  // Looking things up includes the SQL tool, so report numbers are computed, not added up by the model.
  shop: { ...assistantTools.read, queryShopData },
  team: teamTools,
  outreach: outreachTools,
  learning: learningTools,
  files: { copyToSandbox, readPhoto, shareSandboxFile },
  posts: routinePostTools,
  restock: purchaseOrderTools,
  competitors: competitorTools,
  pricing: pricingTools,
  trends: trendsTools,
}

/** The routine's last step: whether the owner should hear about it, and what to tell them. */
const reportTool = createTool({
  id: 'report',
  description:
    'Finish the routine: call once, last. needsAttention = true when the owner should act or know today; false when ' +
    'all is calm. report = what you found and did, for the owner.',
  inputSchema: z.object({
    needsAttention: z.boolean(),
    report: z.string().min(1).max(3000),
  }),
  execute: async ({ needsAttention, report }, context) => {
    const outcome = context.requestContext?.get('outcome') as Outcome | undefined
    if (outcome) Object.assign(outcome, { needsAttention, report })
    return { ok: true }
  },
})

/** Runs one routine at a time with the tools its toolsets allow. */
export const routineAgent = new Agent({
  id: 'routine-agent',
  durable: false,
  name: 'Routine agent',
  // The skills of the agent the job is done by (the operations agent unless the owner picked another).
  skills: ({ requestContext }) => playbookSkills(agentOf(requestContext)),
  instructions: async ({ requestContext }) => {
    const shop = await getWorkspace(getDb())
    return [
      await whoYouAre(getDb(), agentOf(requestContext)),
      `You run "${String(requestContext.get('routineName'))}", a routine the owner of ${shop.name} set up. The shop's timezone is ${shop.timezone}; a <current-time> note gives the date and time now.`,
      'Do what the routine says, using your tools; never guess numbers. Do nothing it does not ask for.',
      'Write for the owner: plain words, short. Bullet points start with "• ". Link to what you mention with the app paths tools return, e.g. [Order #1004](/orders?order=1004).',
      'Finish by calling report once.',
      ...((requestContext.get('toolsets') as RoutineToolset[] | undefined)?.includes('files')
        ? [
            'To make a file (chart, PDF, Excel): copy the data in with copy-to-sandbox, write and run a short Python script that saves it in out/, then share-sandbox-file. It goes to the owner with your report, so just mention it.',
          ]
        : []),
      ...((requestContext.get('toolsets') as RoutineToolset[] | undefined)?.includes('shop')
        ? [
            'For totals, counts, comparisons or going through many records, use one query-shop-data SQL query and report its numbers.',
            await shopDataGuide(getDb(), shop.timezone),
          ]
        : []),
      await ownerWords(getDb(), agentOf(requestContext)),
      AGENT_MEMORY_RULES,
      '',
      'The routine:',
      String(requestContext.get('instructions')),
    ].join('\n')
  },
  // Jobs are the operations agent's work, on its cheap model when it has one.
  memory: agentMemory,
  // The time now goes in as a note per call, so the instructions stay the same and the prompt cache holds.
  inputProcessors: [
    new TaskCostCap(),
    new CurrentTime(async () => (await getWorkspace(getDb())).timezone),
    new ReplyLanguage(),
  ],
  model: async ({ requestContext }) => {
    const agent = await getAgentCached(getDb(), agentOf(requestContext))
    return resolveModel(await getAiSettingsCached(getDb()), agent.cheapModel ?? agent.model)
  },
  // Only routines with the files toolset get the sandbox's command tool.
  workspace: shopWorkspace((get) => ((get('toolsets') as RoutineToolset[] | undefined) ?? []).includes('files')),
  tools: async ({ requestContext }) => {
    const sets = (requestContext.get('toolsets') as RoutineToolset[] | undefined) ?? []
    // Connectors the owner opened to the agent doing the job, "Auto" tools only: nobody is there to approve. Each
    // call is checked against the routine first (see the run's hooks).
    const connected = Object.values(await connectorToolsets(agentOf(requestContext), { unattended: true }))
    const guarded = requestContext.get('guarded') as Map<string, string> | undefined
    for (const set of connected) {
      for (const [name, tool] of Object.entries(set)) {
        guarded?.set(name, String((tool as { description?: string }).description ?? ''))
      }
    }
    const ownTools = await ownerCustomTools(getDb(), { unattended: true })
    return Object.assign({ report: reportTool }, ...sets.map((s) => TOOLSETS[s] ?? {}), ...connected, ownTools)
  },
})

export type RoutineRunResult = {
  routine: Routine
  run: typeof routineRuns.$inferSelect
  /** The owner should hear about this run. */
  notify: boolean
  /** Files the run made (files toolset), to send with the report. */
  files?: { url: string; name: string }[]
  /** It failed too often and switched itself off. */
  paused: boolean
  /** One-tap answers to send with the report on Telegram (the brief's). */
  buttons?: BriefButton[][]
  /** The app page the report links to (a saved report's), instead of Home. */
  link?: string
}

/**
 * One more failed run in a row; the third switches the routine off (its schedule too) with why. Returns the routine
 * as it is now, and whether it just switched off.
 */
async function countFailure(routine: Routine, message: string) {
  const failures = routine.failures + 1
  const paused = failures >= ROUTINE_MAX_FAILURES && routine.enabled
  const [updated] = await getDb()
    .update(routines)
    .set({
      failures,
      ...(paused
        ? { enabled: false, pausedReason: `Switched off after ${failures} failed runs in a row: ${message}` }
        : {}),
    })
    .where(eq(routines.id, routine.id))
    .returning()
  if (paused && updated) await syncRoutineSchedule(updated)
  return { routine: updated ?? routine, paused }
}

/** The shop event a run started on. */
export type RoutineRunEvent = { id: string; type: RoutineEvent; subjectId: string; summary: string }

/**
 * A run that didn't happen, recorded with why ("They asked not to be messaged", "All routines are paused"), so the
 * owner can see why a routine did nothing. Folded together on the routine's page; cleared after 30 days.
 */
async function recordSkip(
  routine: Routine,
  input: { source: RoutineRunItem['source']; key: string },
  why: string,
  /** Who or what it was about, e.g. the customer. */
  about = '',
) {
  const [run] = await getDb()
    .insert(routineRuns)
    .values({
      routineId: routine.id,
      source: input.source,
      key: input.key,
      status: 'skipped',
      error: why,
      report: about,
      finishedAt: new Date(),
    })
    .onConflictDoNothing()
    .returning()
  return run ? { routine, run, notify: false, paused: false } : undefined
}

/** Starts a follow-up routine's follow-up with the event's customer; one that doesn't start is a skip, with why. */
async function runFollowUp(routine: Routine, key: string, event: RoutineRunEvent) {
  const result = await startFollowUp(routine, event)
  if (!result.started) return recordSkip(routine, { source: 'event', key }, result.reason, result.customer)
  const [run] = await getDb()
    .insert(routineRuns)
    .values({
      routineId: routine.id,
      source: 'event',
      key,
      status: 'quiet',
      report: result.report,
      finishedAt: new Date(),
    })
    .onConflictDoNothing()
    .returning()
  return run ? { routine, run, notify: false, paused: false } : undefined
}

/** What the run left waiting for the owner (posts to approve, skill suggestions) makes it "needs you". */
const WAITS_FOR_OWNER = new Set(['drafted', 'suggested'])
const outcomeOf = (actions: Action[], needsAttention: boolean): RoutineOutcome =>
  actions.some((a) => WAITS_FOR_OWNER.has(a.kind)) ? 'needs_you' : needsAttention ? 'found' : 'nothing'

class StoppedByOwner extends Error {
  constructor() {
    super('Stopped by you')
  }
}

/** What a run that kept trying actions its routine doesn't ask for tells the owner. */
const handBackReport = (tried: string[]) =>
  `Stopped: it tried things this routine doesn’t ask for, so nothing was done. Check the routine, or run it again.\n${tried
    .map((t) => `• ${t}`)
    .join('\n')}`

/**
 * Runs a routine in the current shop once per `key` (a schedule fire, an event, a manual run) and records it.
 * Returns nothing for an unknown or switched-off routine, or a key already run; a run that can't start now is a skip.
 */
export async function runRoutine(input: {
  routineId: string
  source: RoutineRunItem['source']
  key: string
  event?: RoutineRunEvent
  /** Which of its times fired (0 = its main trigger), for a scheduled run. */
  slot?: number
}): Promise<RoutineRunResult | undefined> {
  const db = getDb()
  const [routine] = await db.select().from(routines).where(eq(routines.id, input.routineId))
  if (!routine || (!routine.enabled && input.source !== 'manual')) return undefined
  // A one-time trigger is used up once it fires, whatever happens next.
  if (input.source === 'schedule') await retireOnce(routine, input.slot ?? 0)
  // The owner paused all routines: nothing starts on its own until they resume it.
  if (input.source !== 'manual' && (await getAiSettingsCached(db)).autopilotPaused)
    return recordSkip(routine, input, 'All routines are paused')
  if (routine.followUp) return input.event ? runFollowUp(routine, input.key, input.event) : undefined
  // Follow-ups are no AI runs: they don't count towards the cap.
  const [{ recent = 0 } = {}] = await db
    .select({ recent: sql<number>`count(*)::int` })
    .from(routineRuns)
    .innerJoin(routines, eq(routines.id, routineRuns.routineId))
    .where(
      and(
        gte(routineRuns.startedAt, new Date(Date.now() - 86_400_000)),
        sql`${routineRuns.status} <> 'skipped'`,
        sql`${routines.followUp} is null`,
        sql`${routines.builtIn} is null`,
      ),
    )
  // Skip a scheduled or event run while the last one is still going (a stuck one counts for a while at most).
  if (input.source !== 'manual') {
    const [busy] = await db
      .select({ id: routineRuns.id })
      .from(routineRuns)
      .where(
        and(
          eq(routineRuns.routineId, routine.id),
          eq(routineRuns.status, 'running'),
          gte(routineRuns.startedAt, new Date(Date.now() - ROUTINE_RUN_STUCK_MS)),
        ),
      )
      .limit(1)
    if (busy) return recordSkip(routine, input, 'The last run was still going')
  }
  const [run] = await db
    .insert(routineRuns)
    .values({ routineId: routine.id, source: input.source, key: input.key })
    .onConflictDoNothing()
    .returning()
  if (!run) return undefined
  const finish = async (values: Partial<typeof routineRuns.$inferInsert>) => {
    const [done] = await db
      .update(routineRuns)
      .set({ ...values, finishedAt: new Date() })
      .where(eq(routineRuns.id, run.id))
      .returning()
    return done ?? run
  }

  // Built in: the app does the job in code (the daily digest), so it never touches the AI or its caps. It retells
  // Home, so it never waits on Home or rings the bell as something of its own that needs you.
  // A saved report's schedule: its recipe re-run in code (no AI). A failure is always sent, and counts toward the
  // three that switch it off; "only when its numbers change" keeps a run with the same figures quiet.
  if (routine.builtIn === 'report') {
    const done = await runScheduledReport(routine)
    const link = done.reportId ? `/reports/saved/${done.reportId}` : undefined
    if (done.ok === 'busy') {
      const skipped = await finish({ status: 'skipped', error: 'It was already running' })
      return { routine, run: skipped, notify: false, paused: false, link }
    }
    if (!done.ok) {
      const failed = await finish({ status: 'failed', error: done.error, outcome: 'failed' })
      const counted = await countFailure(routine, done.error)
      return { routine: counted.routine, run: failed, notify: true, paused: counted.paused, link }
    }
    const [report] = await db
      .select({ sendWhen: reports.sendWhen })
      .from(reports)
      .where(eq(reports.routineId, routine.id))
    const tell = report?.sendWhen !== 'changed' || done.changed
    const finished = await finish({
      status: tell ? 'done' : 'quiet',
      report: done.report,
      outcome: tell ? 'found' : 'nothing',
      seenAt: input.source === 'manual' ? new Date() : null,
    })
    if (routine.failures > 0) await db.update(routines).set({ failures: 0 }).where(eq(routines.id, routine.id))
    return { routine, run: finished, notify: tell, paused: false, files: tell ? done.files : [], link }
  }

  if (routine.builtIn) {
    const brief = await buildBrief(db)
    const done = await finish({
      status: 'done',
      report: brief.report,
      outcome: brief.needsYou ? 'found' : 'nothing',
    })
    return {
      routine,
      run: done,
      notify: routine.notify === 'always' || brief.needsYou > 0,
      paused: false,
      buttons: brief.buttons,
    }
  }

  if (recent >= ROUTINE_DAILY_CAP) {
    const skipped = await finish({
      status: 'skipped',
      error: `The shop reached ${ROUTINE_DAILY_CAP} routine runs today`,
    })
    return { routine, run: skipped, notify: false, paused: false }
  }
  // At the monthly AI limit routines pause, unless the owner runs one by hand.
  if (input.source !== 'manual' && (await aiLimitCached(db)).paused) {
    const skipped = await finish({ status: 'skipped', error: 'Paused: the shop reached its monthly AI limit' })
    return { routine, run: skipped, notify: false, paused: false }
  }
  if (input.source !== 'manual' && (await agentOverLimit(db, routine.agentKey))) {
    const { name } = await getAgentCached(db, routine.agentKey)
    const skipped = await finish({ status: 'skipped', error: `Paused: ${name} reached its monthly limit` })
    return { routine, run: skipped, notify: false, paused: false }
  }

  const actions: Action[] = []
  // Actions the routine doesn't ask for, blocked before they ran (see the hooks below).
  const tried: string[] = []
  const handBack = new AbortController()
  // Too many blocked actions: the run stops and lands in Updates as "needs you", and the owner hears about it.
  const handedBack = async (): Promise<RoutineRunResult> => {
    const done = await finish({ status: 'done', report: handBackReport(tried), actions, outcome: 'needs_you' })
    return { routine, run: done, notify: true, paused: false }
  }
  try {
    const outcome: Outcome = {}
    const requestContext = new RequestContext()
    requestContext.set('routineId', routine.id)
    requestContext.set('routineName', routine.name)
    requestContext.set('agentKey', routine.agentKey)
    requestContext.set('instructions', routine.instructions)
    requestContext.set('toolsets', routine.toolsets)
    requestContext.set('actions', actions)
    requestContext.set('outcome', outcome)
    // Each routine gets its own sandbox folder, apart from teammates' assistant sessions.
    requestContext.set('userId', `routine-${routine.id}`)
    const sharedFiles: { url: string; name: string }[] = []
    requestContext.set('sharedFiles', sharedFiles)
    // Outside services' tools (name → what it does), checked before each call.
    const guarded = new Map<string, string>()
    requestContext.set('guarded', guarded)
    const prompt = input.event
      ? `It started because: ${input.event.summary}\nDo the routine now.`
      : 'Do the routine now.'
    const { getMastra } = await import('../index.ts')
    // Stop on the run page sets stop_requested_at; check every few seconds and cut the agent short.
    const stop = new AbortController()
    const watch = setInterval(async () => {
      const [row] = await db
        .select({ stop: routineRuns.stopRequestedAt })
        .from(routineRuns)
        .where(eq(routineRuns.id, run.id))
        .catch(() => [])
      if (row?.stop) stop.abort()
    }, 3000)
    const result = await getMastra()
      .getAgentById('routine-agent')
      .generate(prompt, {
        requestContext,
        maxSteps: 16,
        // Each routine's runs under its own name in Studio's trace list.
        tracingOptions: { rootSpanName: `routine: ${routine.name}` },
        abortSignal: AbortSignal.any([stop.signal, handBack.signal]),
        hooks: {
          beforeToolCall: async ({ toolName, input: args }) => {
            if (!guarded.has(toolName)) return
            const asked = {
              routineName: routine.name,
              instructions: routine.instructions,
              startedBecause: input.event?.summary,
            }
            if (await routineAsksFor(asked, { tool: toolName, description: guarded.get(toolName), input: args })) return
            tried.push(`${toolName.replaceAll('_', ' ')}: ${JSON.stringify(args).slice(0, 160)}`)
            if (tried.length >= ROUTINE_MAX_BLOCKS) handBack.abort()
            return {
              proceed: false,
              output: {
                ok: false,
                error: 'Not done: this routine doesn’t ask for that. Do only what the routine says.',
              },
            }
          },
        },
        memory: { thread: agentThread(routine.agentKey, 'jobs'), resource: agentResource(routine.agentKey) },
      })
      .finally(() => clearInterval(watch))
    // Whatever it saved, keep memory safe and small.
    await cleanAgentMemory(
      (await getMastra().getAgentById('routine-agent').getMemory()) as typeof agentMemory,
      routine.agentKey,
    ).catch((err) => log.warn('[memory] clean failed:', err))
    if (stop.signal.aborted) throw new StoppedByOwner()
    if (handBack.signal.aborted) return await handedBack()
    // Stopped by a check (its per-task AI limit): a failed run, with the reason the owner sees.
    if (result.tripwire) throw new Error(result.tripwire.reason)
    const report =
      outcome.report?.trim() ||
      result.steps
        .map((s) => s.text?.trim())
        .filter(Boolean)
        .at(-1) ||
      result.text.trim()
    // A run that never said "all calm" is reported, to be safe.
    const needsAttention = outcome.needsAttention ?? true
    const tell = routine.notify === 'always' || (routine.notify === 'needed' && needsAttention)
    // The bell and the run history get links; Telegram gets the files themselves.
    const withFiles = sharedFiles.length
      ? `${report}\n\n${sharedFiles.map((f) => `[${f.name}](${f.url})`).join('\n')}`
      : report
    const done = await finish({
      status: tell ? 'done' : 'quiet',
      report: withFiles,
      actions,
      aiTraceId: result.traceId ?? null,
      outcome: outcomeOf(actions, needsAttention),
      // "Run now": the owner watched it finish, so it isn't news in Updates.
      seenAt: input.source === 'manual' ? new Date() : null,
    })
    if (routine.failures > 0) await db.update(routines).set({ failures: 0 }).where(eq(routines.id, routine.id))
    return { routine, run: done, notify: tell && Boolean(report), paused: false, files: sharedFiles }
  } catch (err) {
    if (handBack.signal.aborted) return handedBack()
    // Stopped by the owner: not a failure, nothing to tell.
    const [stopped] = await db
      .select({ at: routineRuns.stopRequestedAt })
      .from(routineRuns)
      .where(eq(routineRuns.id, run.id))
    if (err instanceof StoppedByOwner || stopped?.at) {
      const done = await finish({ status: 'skipped', error: 'Stopped by you' })
      return { routine, run: done, notify: false, paused: false }
    }
    const message = err instanceof Error ? err.message.slice(0, 300) : 'The run failed'
    const failed = await finish({
      status: 'failed',
      error: message,
      outcome: 'failed',
      seenAt: input.source === 'manual' ? new Date() : null,
    })
    const counted = await countFailure(routine, message)
    return { routine: counted.routine, run: failed, notify: false, paused: counted.paused }
  }
}

// --- Schedules -------------------------------------------------------------------------------------

const fireInput = z.object({ routineId: z.string(), shopId: z.string(), slot: z.number().int().optional() })
let fireHandler: ((job: RoutineRunJob) => Promise<void>) | undefined

/** Where scheduled fires go (the worker queues them). Without one, this process never runs routines. */
export function onRoutineFire(handler: (job: RoutineRunJob) => Promise<void>) {
  fireHandler = handler
}

/** The workflow each routine's Mastra schedule starts: it hands the fire to the job queue. */
export const runRoutineWorkflow = createWorkflow({
  id: 'run-routine',
  inputSchema: fireInput,
  outputSchema: z.object({ ok: z.boolean() }),
})
  .then(
    createStep({
      id: 'fire',
      inputSchema: fireInput,
      outputSchema: z.object({ ok: z.boolean() }),
      execute: async ({ inputData, runId }) => {
        if (!fireHandler) throw new Error('No routine runner in this process')
        await fireHandler({ ...inputData, source: 'schedule', key: runId })
        return { ok: true }
      },
    }),
  )
  .commit()

/** A job's own schedule id for one of its times: slot 0 keeps the id jobs had before they could have several. */
const ownIdOf = (routineId: string, slot = 0) => (slot ? `routine-${routineId}-${slot}` : `routine-${routineId}`)
/** Mastra's id for that schedule (it prefixes workflow schedule ids with "schedule_"). */
export const scheduleIdOf = (routineId: string, slot = 0) => `schedule_${ownIdOf(routineId, slot)}`

/** A job's times in slot order: its main trigger, then its extra ones. */
const timesOf = (routine: Routine) => [routine.trigger, ...(routine.extraTriggers ?? [])]

/**
 * After a one-time trigger fires, it's taken off the job: an extra one is dropped, a main one is replaced by the
 * first extra time, and a job left with no times switches off.
 */
async function retireOnce(routine: Routine, slot: number) {
  const times = timesOf(routine)
  if (times[slot]?.type !== 'once') return
  const rest = times.filter((_, i) => i !== slot)
  const [first, ...extra] = rest
  const [updated] = await getDb()
    .update(routines)
    .set(first ? { trigger: first, extraTriggers: extra } : { enabled: false, pausedReason: null })
    .where(eq(routines.id, routine.id))
    .returning()
  if (updated) await syncRoutineSchedule(updated)
}

/**
 * Makes the routine's Mastra schedule match it: created or updated for an enabled scheduled routine (in its own
 * time zone, or the shop's), removed otherwise. Call inside the routine's shop after every change.
 */
export async function syncRoutineSchedule(routine: Routine) {
  const { getMastra } = await import('../index.ts')
  const schedules = getMastra().schedules
  const shopZone = (await getWorkspace(getDb())).timezone
  const times = timesOf(routine)
  for (let slot = 0; slot < ROUTINE_MAX_TRIGGERS; slot++) {
    const id = scheduleIdOf(routine.id, slot)
    const existing = await schedules.get(id)
    const t = times[slot]
    const cron = t ? routineCron(t) : null
    if (!routine.enabled || !t || !cron) {
      if (existing) await schedules.delete(id)
      continue
    }
    const timezone = ('timezone' in t && t.timezone) || shopZone
    if (!existing) {
      await schedules.create({
        id: ownIdOf(routine.id, slot),
        workflowId: 'run-routine',
        cron,
        timezone,
        inputData: { routineId: routine.id, shopId: requireShopId(), slot },
      })
      continue
    }
    const changed = existing.cron !== cron || existing.timezone !== timezone || existing.status !== 'active'
    if (changed) await schedules.update(id, { cron, timezone, status: 'active' })
  }
}

/** Removes a deleted routine's schedules. */
export async function dropRoutineSchedule(routineId: string) {
  const { getMastra } = await import('../index.ts')
  const schedules = getMastra().schedules
  for (let slot = 0; slot < ROUTINE_MAX_TRIGGERS; slot++) {
    if (await schedules.get(scheduleIdOf(routineId, slot))) await schedules.delete(scheduleIdOf(routineId, slot))
  }
}

/** Adds a gallery template to the current shop as an ordinary routine. */
export async function addRoutineFromTemplate(
  template: RoutineTemplate,
  options: { enabled?: boolean; createdByUserId?: string } = {},
) {
  const [created] = await getDb()
    .insert(routines)
    .values({
      templateKey: template.key,
      name: template.name,
      instructions: template.instructions,
      trigger: template.trigger,
      followUp: template.followUp,
      builtIn: template.builtIn ?? null,
      toolsets: template.toolsets,
      notify: template.notify,
      channels: template.channels,
      enabled: options.enabled ?? true,
      createdByUserId: options.createdByUserId ?? null,
    })
    .returning()
  if (!created) throw new Error('routine insert failed')
  await syncRoutineSchedule(created)
  return created
}

/**
 * Adds the ready-made routines the current shop doesn't have yet, each once: new ones reach existing shops, and
 * ones the owner deleted stay deleted. Ones that can reach the owner nowhere yet (no Telegram bot, no email on this
 * install) start off.
 */
export async function installRoutines() {
  const db = getDb()
  const done = new Set(await installedTemplates(db))
  const missing = ROUTINE_TEMPLATES.filter((t) => t.installed && !done.has(t.key))
  if (missing.length === 0) return
  const [bot] = await db.select({ shopId: telegramBots.shopId }).from(telegramBots)
  for (const template of missing) {
    const reaches = (channel: string) =>
      channel === 'telegram' ? Boolean(bot) : channel === 'email' ? emailConfigured : true
    const unreachable = !template.followUp && !template.channels.some(reaches)
    await addRoutineFromTemplate(template, { enabled: !unreachable })
    await markTemplatesInstalled(db, [template.key])
  }
}

/** Brings every routine schedule of the current shop in line (after a restart or a time zone change). */
export async function syncShopSchedules() {
  for (const routine of await getDb().select().from(routines)) await syncRoutineSchedule(routine)
}

/** A scheduled run this late hasn't happened: the worker was down or the scheduler stuck. */
const MISSED_AFTER_MS = 30 * 60_000

/**
 * Routines whose scheduled time passed without a run (Zowie's "a flow went quiet"): the shop's team hears once a
 * day per routine, so a routine that silently stopped isn't trusted to be doing its job. Nothing is re-run here;
 * Mastra fires it again when its scheduler is back.
 */
export async function alertMissedRoutines() {
  const { getMastra } = await import('../index.ts')
  const late = (await getMastra().schedules.list({ workflowId: 'run-routine', status: 'active' })).filter(
    (s) => s.nextFireAt < Date.now() - MISSED_AFTER_MS,
  )
  const db = getDb()
  for (const s of late) {
    const input = ('inputData' in s ? s.inputData : undefined) as { routineId?: string; shopId?: string } | undefined
    if (!input?.routineId || !input.shopId) continue
    await inShop(input.shopId, async () => {
      const [routine] = await db
        .select({ name: routines.name, enabled: routines.enabled })
        .from(routines)
        .where(eq(routines.id, input.routineId as string))
      if (!routine?.enabled) return
      const body = `${routine.name} didn’t run at its time. It runs again once the app’s background worker is back: check Settings → System.`
      const [told] = await db
        .select({ id: notifications.id })
        .from(notifications)
        .where(and(eq(notifications.body, body), gt(notifications.createdAt, new Date(Date.now() - 24 * 3_600_000))))
        .limit(1)
      if (told) return
      await notifyTeam(db, { kind: 'routine', actorType: 'system', body })
    })
  }
}
