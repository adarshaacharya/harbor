import {
  cancelPurchaseOrder,
  type Db,
  draftPurchaseOrder,
  listPurchaseOrders,
  PurchaseOrderError,
  placePurchaseOrder,
  receivePurchaseOrder,
} from '@harbor/db'
import { receivePurchaseOrderBody } from '@harbor/shared'
import { zValidator } from '@hono/zod-validator'
import { type Context, Hono } from 'hono'
import { z } from 'zod'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

const draftBody = z.object({
  supplierId: z.uuid(),
  items: z
    .array(z.object({ variantId: z.uuid(), quantity: z.number().int().min(1).max(100_000) }))
    .min(1)
    .max(50),
  message: z.string().trim().max(1500).default(''),
})

/** A refusal the owner can act on, instead of an error. */
async function attempt(c: Context, run: () => Promise<unknown>) {
  try {
    await run()
    return c.body(null, 204)
  } catch (err) {
    if (err instanceof PurchaseOrderError) return c.json({ error: err.message }, 409)
    throw err
  }
}

/** Orders to suppliers: drafted (by the stock agent or a teammate), placed by the owner, received into stock. */
export function purchaseOrderRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()
  app.get('/', can('read', 'Product'), async (c) => c.json(await listPurchaseOrders(db)))
  app.post('/', can('update', 'Product'), zValidator('json', draftBody), async (c) => {
    try {
      const id = await draftPurchaseOrder(db, { ...c.req.valid('json'), createdBy: 'user' })
      return c.json({ id }, 201)
    } catch (err) {
      if (err instanceof PurchaseOrderError) return c.json({ error: err.message }, 409)
      throw err
    }
  })
  app.post('/:id/place', can('update', 'Product'), (c) => attempt(c, () => placePurchaseOrder(db, c.req.param('id'))))
  app.post('/:id/cancel', can('update', 'Product'), (c) => attempt(c, () => cancelPurchaseOrder(db, c.req.param('id'))))
  app.post('/:id/receive', can('update', 'Product'), zValidator('json', receivePurchaseOrderBody), (c) =>
    attempt(c, () =>
      receivePurchaseOrder(db, c.req.param('id'), { userId: c.get('user').id }, c.req.valid('json').received),
    ),
  )
  return app
}
