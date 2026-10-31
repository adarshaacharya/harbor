import { zValidator } from '@hono/zod-validator'
import {
  addRoutineFromTemplate,
  dropRoutineSchedule,
  explainTrace,
  findTemplate,
  ROUTINE_TEMPLATES,
  runRoutine,
  syncRoutineSchedule,
} from '@omni/ai'
import {
  aiSettings,
  canRunJobs,
  clearAiSettingsCache,
  costByTrace,
  type Db,
  desc,
  eq,
  getAiSettings,
  listRoutines,
  routineRuns,
  routines,
  toRoutineItem,
  toRoutineRunItem,
} from '@omni/db'
import {
  type AutopilotState,
  createRoutineBody,
  isCustomerEvent,
  pauseAgentBody,
  type RoutineTemplate,
  routinePatchBody,
} from '@omni/shared'
import { Hono } from 'hono'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'
import { modelError } from './ai.ts'

const NO_SUCH_AGENT = 'Pick an agent that works for you'

export function routineRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()

  app.get('/', async (c) => c.json(await listRoutines(db)))

  // Autopilot paused as a whole: no scheduled or event runs until resumed; a manual run still works.
  app.get('/state', async (c) => c.json({ paused: (await getAiSettings(db)).autopilotPaused } satisfies AutopilotState))
  app.put('/state', can('update', 'Workspace'), zValidator('json', pauseAgentBody), async (c) => {
    await getAiSettings(db)
    await db.update(aiSettings).set({ autopilotPaused: c.req.valid('json').paused })
    clearAiSettingsCache()
    return c.json({ paused: c.req.valid('json').paused } satisfies AutopilotState)
  })

  // The gallery, with whether each template is already in this shop.
  app.get('/templates', async (c) => {
    const keys = new Set((await db.select({ key: routines.templateKey }).from(routines)).map((r) => r.key))
    return c.json(
      ROUTINE_TEMPLATES.map((t): RoutineTemplate & { added: boolean } => ({ ...t, added: keys.has(t.key) })),
    )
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

  app.get('/:id/runs', async (c) => {
    const rows = await db
      .select()
      .from(routineRuns)
      .where(eq(routineRuns.routineId, c.req.param('id')))
      .orderBy(desc(routineRuns.startedAt))
      .limit(30)
    const costs = await costByTrace(
      db,
      rows.flatMap((r) => (r.aiTraceId ? [r.aiTraceId] : [])),
    )
    return c.json(rows.map((r) => toRoutineRunItem(r, costs.get(r.aiTraceId ?? '') ?? null)))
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
