import { zValidator } from '@hono/zod-validator'
import { type Db, DiscountCodeTaken, deleteDiscountCode, listDiscountCodes, saveDiscountCode } from '@omni/db'
import { discountCodeBody } from '@omni/shared'
import { Hono } from 'hono'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

/** The shop's own discount codes. They change what customers pay, so only owners and admins make them. */
export function discountRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()

  app.get('/', can('read', 'Order'), async (c) => c.json(await listDiscountCodes(db)))

  const save = async (body: Parameters<typeof saveDiscountCode>[1], id?: string) => {
    try {
      return { row: await saveDiscountCode(db, body, id) }
    } catch (err) {
      if (err instanceof DiscountCodeTaken) return { error: err.message }
      throw err
    }
  }

  app.post('/', can('update', 'Workspace'), zValidator('json', discountCodeBody), async (c) => {
    const { row, error } = await save(c.req.valid('json'))
    if (error) return c.json({ error }, 409)
    return c.json(row, 201)
  })

  app.put('/:id', can('update', 'Workspace'), zValidator('json', discountCodeBody), async (c) => {
    const { row, error } = await save(c.req.valid('json'), c.req.param('id'))
    if (error) return c.json({ error }, 409)
    if (!row) return c.json({ error: 'Code not found' }, 404)
    return c.json(row)
  })

  app.delete('/:id', can('update', 'Workspace'), async (c) => {
    await deleteDiscountCode(db, c.req.param('id'))
    return c.body(null, 204)
  })

  return app
}
