import { addFromLibrary, listLibrary } from '@harbor/ai'
import { Hono } from 'hono'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

/** The Library: ready-made agents, skills and routines, and adding one to the shop. */
export function libraryRoutes() {
  const app = new Hono<AuthEnv>()

  app.get('/', can('read', 'Workspace'), async (c) => c.json(await listLibrary()))

  app.post('/:key', can('update', 'Workspace'), async (c) => {
    const added = await addFromLibrary(c.req.param('key'), c.get('user').id)
    if (!added) return c.json({ error: 'Not in the Library' }, 404)
    return c.json(added, 201)
  })

  return app
}
