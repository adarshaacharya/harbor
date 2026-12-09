import { draftTargetPlan } from '@harbor/ai'
import {
  createTarget,
  type Db,
  deleteTarget,
  getTarget,
  listTargets,
  saveTargetPlan,
  stopTarget,
  TargetError,
  targetFacts,
} from '@harbor/db'
import { targetBody } from '@harbor/shared'
import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

/** The shop's targets and their progress, counted from orders. Owners and admins set them. */
export function targetRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()

  app.get('/', can('read', 'Order'), async (c) => c.json(await listTargets(db)))

  app.post('/', can('update', 'Workspace'), zValidator('json', targetBody), async (c) => {
    try {
      const made = await createTarget(db, c.req.valid('json'))
      return c.json(made ? await getTarget(db, made.id) : null, 201)
    } catch (err) {
      if (err instanceof TargetError) return c.json({ error: err.message }, 400)
      throw err
    }
  })

  // The agent drafts a plan toward the target from facts counted here. It costs an AI call, so only on request.
  app.post('/:id/plan', can('update', 'Workspace'), async (c) => {
    const id = c.req.param('id')
    const facts = await targetFacts(db, id)
    if (!facts) return c.json({ error: 'Target not found' }, 404)
    try {
      await saveTargetPlan(db, id, await draftTargetPlan(facts))
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Couldn’t draft a plan' }, 502)
    }
    return c.json(await getTarget(db, id))
  })

  app.post('/:id/stop', can('update', 'Workspace'), async (c) => {
    await stopTarget(db, c.req.param('id'))
    return c.json(await getTarget(db, c.req.param('id')))
  })

  app.delete('/:id', can('update', 'Workspace'), async (c) => {
    await deleteTarget(db, c.req.param('id'))
    return c.body(null, 204)
  })

  return app
}
