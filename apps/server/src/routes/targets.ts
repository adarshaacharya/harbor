import { zValidator } from '@hono/zod-validator'
import { createTarget, type Db, deleteTarget, getTarget, listTargets, stopTarget, TargetError } from '@omni/db'
import { targetBody } from '@omni/shared'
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
