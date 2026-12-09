import { changeBatch, type Db, productChanges, undoChanges } from '@harbor/db'
import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { z } from 'zod'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

/** Changes to prices, stock, product details and the shop page: a product's history, and Undo / Redo. */
export function changeRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()
  const batch = zValidator('param', z.object({ batchId: z.uuid() }))

  app.get('/', zValidator('query', z.object({ product: z.uuid() })), async (c) =>
    c.json(await productChanges(db, c.req.valid('query').product)),
  )

  app.get('/:batchId', batch, async (c) => {
    const found = await changeBatch(db, c.req.valid('param').batchId)
    return found ? c.json(found) : c.json({ error: 'Too old to undo' }, 404)
  })

  // Undoing an undo is Redo.
  app.post(
    '/:batchId/undo',
    can('update', 'Product'),
    batch,
    zValidator('json', z.object({ ids: z.array(z.uuid()).max(500).optional() })),
    async (c) => {
      const { ids } = c.req.valid('json')
      const result = await undoChanges(db, c.req.valid('param').batchId, c.get('user').id, ids)
      return result ? c.json(result) : c.json({ error: 'Already undone, or too old to undo' }, 409)
    },
  )

  return app
}
