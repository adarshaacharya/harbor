import { asc, type Db, eq, products, sql, suppliers } from '@harbor/db'
import { type SupplierItem, supplierBody } from '@harbor/shared'
import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

const TAKEN = 'A supplier with that name already exists'

/** Who the shop buys from. Removing one leaves its products without a supplier. */
export function supplierRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()

  app.get('/', can('read', 'Product'), async (c) => {
    const rows = await db
      .select({
        id: suppliers.id,
        name: suppliers.name,
        contact: suppliers.contact,
        leadDays: suppliers.leadDays,
        paymentTerms: suppliers.paymentTerms,
        notes: suppliers.notes,
        // Written against "suppliers" by name: inside a select list drizzle drops the table from column names.
        products: sql<number>`(select count(*)::int from ${products} p where p.supplier_id = "suppliers"."id")`,
      })
      .from(suppliers)
      .orderBy(asc(suppliers.name))
    return c.json(rows satisfies SupplierItem[])
  })

  app.post('/', can('update', 'Product'), zValidator('json', supplierBody), async (c) => {
    const [created] = await db.insert(suppliers).values(c.req.valid('json')).onConflictDoNothing().returning()
    if (!created) return c.json({ error: TAKEN }, 409)
    return c.json(created, 201)
  })

  app.patch('/:id', can('update', 'Product'), zValidator('json', supplierBody.partial()), async (c) => {
    const updated = await db
      .update(suppliers)
      .set(c.req.valid('json'))
      .where(eq(suppliers.id, c.req.param('id')))
      .returning()
      .catch((err: { code?: string }) => (err.code === '23505' ? null : Promise.reject(err)))
    if (updated === null) return c.json({ error: TAKEN }, 409)
    if (!updated[0]) return c.json({ error: 'Supplier not found' }, 404)
    return c.json(updated[0])
  })

  app.delete('/:id', can('update', 'Product'), async (c) => {
    const [deleted] = await db
      .delete(suppliers)
      .where(eq(suppliers.id, c.req.param('id')))
      .returning({ id: suppliers.id })
    if (!deleted) return c.json({ error: 'Supplier not found' }, 404)
    return c.body(null, 204)
  })

  return app
}
