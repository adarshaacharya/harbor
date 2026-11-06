import { zValidator } from '@hono/zod-validator'
import {
  addRoutineFromTemplate,
  draftJob,
  dropRoutineSchedule,
  explainTrace,
  findTemplate,
  ROUTINE_TEMPLATES,
  runRoutine,
  syncRoutineSchedule,
} from '@omni/ai'
import { activeStore } from '@omni/connectors'
import {
  aiSettings,
  and,
  canRunJobs,
  clearAiSettingsCache,
  costByTrace,
  type Db,
  desc,
  eq,
  getAiSettings,
  isNotNull,
  isNull,
  listRoutines,
  lt,
  routineHealth,
  routineRuns,
  routines,
  sql,
  toRoutineItem,
  toRoutineRunItem,
} from '@omni/db'
import {
  createRoutineBody,
  draftJobBody,
  isCustomerEvent,
  pauseAgentBody,
  type RoutinesState,
  type RoutineTemplate,
  type RoutineUpdateItem,
  routinePatchBody,
  routineRunsParams,
  runbookNoteBody,
} from '@omni/shared'
import { Hono } from 'hono'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'
import { modelError } from './ai.ts'

const NO_SUCH_AGENT = 'Pick an agent that works for you'

export function routineRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()

  app.get('/', async (c) => c.json(await listRoutines(db)))

  // Routines paused as a whole: no scheduled or event runs until resumed; a manual run still works.
  app.get('/state', async (c) => c.json({ paused: (await getAiSettings(db)).autopilotPaused } satisfies RoutinesState))
  app.put('/state', can('update', 'Workspace'), zValidator('json', pauseAgentBody), async (c) => {
    await getAiSettings(db)
    await db.update(aiSettings).set({ autopilotPaused: c.req.valid('json').paused })
    clearAiSettingsCache()
    return c.json({ paused: c.req.valid('json').paused } satisfies RoutinesState)
  })

  // The gallery, with whether each template is already in this shop.
  app.get('/templates', async (c) => {
    const keys = new Set((await db.select({ key: routines.templateKey }).from(routines)).map((r) => r.key))
    return c.json(
      ROUTINE_TEMPLATES.map((t): RoutineTemplate & { added: boolean } => ({ ...t, added: keys.has(t.key) })),
    )
  })

  // "Describe it": a job drafted from the owner's own words, to fill in the New routine form.
  app.post('/draft', can('update', 'Workspace'), zValidator('json', draftJobBody), async (c) => {
    try {
      return c.json(await draftJob(c.req.valid('json').text))
    } catch (err) {
      return c.json({ error: modelError(err) }, 502)
    }
  })

  app.post('/', can('update', 'Workspace'), zValidator('json', createRoutineBody), async (c) => {
    const body = c.req.valid('json')
    const createdByUserId = c.get('user').id
    if (!('instructions' in body)) {
      const template = findTemplate(body.templateKey)
      if (!template) return c.json({ error: 'No such template' }, 404)
      const created = await addRoutineFromTemplate(template, { createdByUserId })
      return c.json(toRoutineItem(created), 201)
    }
    if (body.agentKey && !(await canRunJobs(db, body.agentKey))) return c.json({ error: NO_SUCH_AGENT }, 400)
    const [created] = await db
      .insert(routines)
      .values({ ...body, templateKey: body.templateKey ?? null, createdByUserId })
      .returning()
    if (!created) throw new Error('routine insert failed')
    await syncRoutineSchedule(created)
    return c.json(toRoutineItem(created), 201)
  })

  app.patch('/:id', can('update', 'Workspace'), zValidator('json', routinePatchBody), async (c) => {
    const changes = c.req.valid('json')
    const [current] = await db
      .select({ trigger: routines.trigger, followUp: routines.followUp })
      .from(routines)
      .where(eq(routines.id, c.req.param('id')))
    if (!current) return c.json({ error: 'Routine not found' }, 404)
    if (changes.agentKey && !(await canRunJobs(db, changes.agentKey))) return c.json({ error: NO_SUCH_AGENT }, 400)
    const trigger = changes.trigger ?? current.trigger
    const followUp = changes.followUp === undefined ? current.followUp : changes.followUp
    if (followUp && !(trigger.type === 'event' && isCustomerEvent(trigger.event))) {
      return c.json({ error: 'A routine that messages customers starts when something happens with a customer' }, 400)
    }
    const [updated] = await db
      .update(routines)
      .set({
        ...changes,
        // Switching a routine back on gives it a fresh start.
        ...(changes.enabled ? { pausedReason: null, failures: 0 } : {}),
        updatedAt: new Date(),
      })
      .where(eq(routines.id, c.req.param('id')))
      .returning()
    if (!updated) return c.json({ error: 'Routine not found' }, 404)
    await syncRoutineSchedule(updated)
    return c.json(toRoutineItem(updated))
  })

  app.delete('/:id', can('update', 'Workspace'), async (c) => {
    const [deleted] = await db
      .delete(routines)
      .where(eq(routines.id, c.req.param('id')))
      .returning({ id: routines.id })
    if (!deleted) return c.json({ error: 'Routine not found' }, 404)
    await dropRoutineSchedule(deleted.id)
    return c.json({ ok: true })
  })

  // "Run now": runs it here and waits for the result (usually under a minute). Not sent to Telegram or the bell:
  // whoever pressed it is watching.
  app.post('/:id/run', can('update', 'Workspace'), async (c) => {
    const [routine] = await db
      .select({ followUp: routines.followUp })
      .from(routines)
      .where(eq(routines.id, c.req.param('id')))
    if (!routine) return c.json({ error: 'Routine not found' }, 404)
    if (routine.followUp) return c.json({ error: 'A routine that messages customers starts on its own' }, 400)
    try {
      const result = await runRoutine({ routineId: c.req.param('id'), source: 'manual', key: `manual:${Date.now()}` })
      if (!result) return c.json({ error: 'Routine not found' }, 404)
      return c.json(toRoutineRunItem(result.run))
    } catch (err) {
      return c.json({ error: modelError(err) }, 502)
    }
  })

  // Newest first, a page at a time: `before` is the start time of the last run already shown.
  // Why it may be doing nothing: setup it needs, what it waits for, and runs it skipped lately.
  app.get('/:id/health', async (c) => {
    const [routine] = await db
      .select()
      .from(routines)
      .where(eq(routines.id, c.req.param('id')))
    if (!routine) return c.notFound()
    const store = await activeStore(db).catch(() => null)
    return c.json(
      await routineHealth(db, routine, store ? { kind: store.kind, lastError: store.source.lastError } : null),
    )
  })

  app.get('/:id/runs', zValidator('query', routineRunsParams), async (c) => {
    const { before, limit } = c.req.valid('query')
    const rows = await db
      .select()
      .from(routineRuns)
      .where(
        and(
          eq(routineRuns.routineId, c.req.param('id')),
          before ? lt(routineRuns.startedAt, new Date(before)) : undefined,
        ),
      )
      .orderBy(desc(routineRuns.startedAt))
      .limit(limit)
    const costs = await costByTrace(
      db,
      rows.flatMap((r) => (r.aiTraceId ? [r.aiTraceId] : [])),
    )
    return c.json(rows.map((r) => toRoutineRunItem(r, costs.get(r.aiTraceId ?? '') ?? null)))
  })

  // Updates: every routine's finished runs in one list, newest first, a page at a time.
  app.get('/updates', zValidator('query', routineRunsParams), async (c) => {
    const { before, limit } = c.req.valid('query')
    const rows = await db
      .select({ run: routineRuns, routineName: routines.name })
      .from(routineRuns)
      .innerJoin(routines, eq(routines.id, routineRuns.routineId))
      .where(and(isNotNull(routineRuns.outcome), before ? lt(routineRuns.startedAt, new Date(before)) : undefined))
      .orderBy(desc(routineRuns.startedAt))
      .limit(limit)
    return c.json(
      rows.map(
        (r): RoutineUpdateItem => ({
          routineId: r.run.routineId,
          routineName: r.routineName,
          run: toRoutineRunItem(r.run),
        }),
      ),
    )
  })

  // How many updates nobody has opened yet, for the count next to Routines.
  app.get('/updates/unread', async (c) => {
    const [row] = await db
      .select({ unread: sql<number>`count(*)::int` })
      .from(routineRuns)
      .where(and(isNotNull(routineRuns.outcome), isNull(routineRuns.seenAt)))
    return c.json({ unread: row?.unread ?? 0 })
  })

  // Mark all as read.
  app.post('/updates/seen', async (c) => {
    await db
      .update(routineRuns)
      .set({ seenAt: new Date() })
      .where(and(isNotNull(routineRuns.outcome), isNull(routineRuns.seenAt)))
    return c.body(null, 204)
  })

  // Opened: read from now on.
  app.post('/runs/:runId/seen', async (c) => {
    await db
      .update(routineRuns)
      .set({ seenAt: new Date() })
      .where(and(eq(routineRuns.id, c.req.param('runId')), isNull(routineRuns.seenAt)))
    return c.body(null, 204)
  })

  // One run with its job, for the run page.
  app.get('/runs/:runId', async (c) => {
    const [run] = await db
      .select()
      .from(routineRuns)
      .where(eq(routineRuns.id, c.req.param('runId')))
    if (!run) return c.json({ error: 'Run not found' }, 404)
    const costs = await costByTrace(db, run.aiTraceId ? [run.aiTraceId] : [])
    return c.json({ routineId: run.routineId, run: toRoutineRunItem(run, costs.get(run.aiTraceId ?? '') ?? null) })
  })

  // Stop a running job: it notices within seconds and ends without counting as a failure.
  app.post('/runs/:runId/stop', can('update', 'Workspace'), async (c) => {
    const [run] = await db
      .update(routineRuns)
      .set({ stopRequestedAt: new Date() })
      .where(and(eq(routineRuns.id, c.req.param('runId')), eq(routineRuns.status, 'running')))
      .returning({ id: routineRuns.id })
    return run ? c.body(null, 204) : c.json({ error: 'It already finished' }, 409)
  })

  // "For next time": the owner's note goes into the job's runbook, under Notes from you, so every run reads it.
  app.post('/:id/notes', can('update', 'Workspace'), zValidator('json', runbookNoteBody), async (c) => {
    const [routine] = await db
      .select()
      .from(routines)
      .where(eq(routines.id, c.req.param('id')))
    if (!routine) return c.json({ error: 'Routine not found' }, 404)
    const heading = '**Notes from you**'
    const note = `- ${c.req.valid('json').text.replace(/\s+/g, ' ')}`
    const instructions = routine.instructions.includes(heading)
      ? `${routine.instructions.trimEnd()}\n${note}`
      : `${routine.instructions.trimEnd()}\n\n${heading}\n${note}`
    if (instructions.length > 4000) return c.json({ error: 'The runbook is full; edit it to make room' }, 400)
    const [updated] = await db
      .update(routines)
      .set({ instructions, updatedAt: new Date() })
      .where(eq(routines.id, routine.id))
      .returning()
    return c.json(toRoutineItem(updated ?? routine))
  })

  app.get('/runs/:runId/explain', async (c) => {
    const [run] = await db
      .select({ traceId: routineRuns.aiTraceId })
      .from(routineRuns)
      .where(eq(routineRuns.id, c.req.param('runId')))
    if (!run?.traceId) return c.json({ error: 'No AI trace for this run' }, 404)
    const explained = await explainTrace(run.traceId)
    return explained ? c.json(explained) : c.json({ error: 'The trace is no longer available' }, 404)
  })

  return app
}
