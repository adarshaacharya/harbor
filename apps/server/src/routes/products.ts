import { zValidator } from '@hono/zod-validator'
import { and, type Db, eq, getProduct, listProducts, products, productVariants } from '@omni/db'
import { createProductBody, updateVariantBody, variantInput } from '@omni/shared'
import { Hono } from 'hono'
import { z } from 'zod'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

export function productRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()

  app.get('/', async (c) => c.json(await listProducts(db)))

  app.post('/', can('create', 'Product'), zValidator('json', createProductBody), async (c) => {
    const { variants, ...product } = c.req.valid('json')
    const id = await db.transaction(async (tx) => {
      const [created] = await tx.insert(products).values(product).returning({ id: products.id })
      if (!created) throw new Error('product insert failed')
      await tx.insert(productVariants).values(variants.map((v) => ({ ...v, productId: created.id })))
      return created.id
    })
    return c.json(await getProduct(db, id), 201)
  })

  app.patch(
    '/:id',
    can('update', 'Product'),
    zValidator(
      'json',
      z
        .object({ name: z.string().trim().min(1).max(200), description: z.string().max(2000), active: z.boolean() })
        .partial(),
    ),
    async (c) => {
      const [updated] = await db
        .update(products)
        .set(c.req.valid('json'))
        .where(eq(products.id, c.req.param('id')))
        .returning({ id: products.id })
      if (!updated) return c.json({ error: 'Product not found' }, 404)
      return c.json(await getProduct(db, updated.id))
    },
  )

  app.delete('/:id', can('delete', 'Product'), async (c) => {
    const [deleted] = await db
      .delete(products)
      .where(eq(products.id, c.req.param('id')))
      .returning({ id: products.id })
    if (!deleted) return c.json({ error: 'Product not found' }, 404)
    return c.body(null, 204)
  })

  app.post('/:id/variants', can('create', 'Product'), zValidator('json', variantInput), async (c) => {
    const productId = c.req.param('id')
    if (!(await getProduct(db, productId))) return c.json({ error: 'Product not found' }, 404)
    await db.insert(productVariants).values({ ...c.req.valid('json'), productId })
    return c.json(await getProduct(db, productId), 201)
  })

  app.patch('/:id/variants/:variantId', can('update', 'Product'), zValidator('json', updateVariantBody), async (c) => {
    const productId = c.req.param('id')
    const [updated] = await db
      .update(productVariants)
      .set(c.req.valid('json'))
      .where(and(eq(productVariants.id, c.req.param('variantId')), eq(productVariants.productId, productId)))
      .returning({ id: productVariants.id })
    if (!updated) return c.json({ error: 'Variant not found' }, 404)
    return c.json(await getProduct(db, productId))
  })

  app.delete('/:id/variants/:variantId', async (c) => {
    const productId = c.req.param('id')
    const [deleted] = await db
      .delete(productVariants)
      .where(and(eq(productVariants.id, c.req.param('variantId')), eq(productVariants.productId, productId)))
      .returning({ id: productVariants.id })
    if (!deleted) return c.json({ error: 'Variant not found' }, 404)
    return c.json(await getProduct(db, productId))
  })

  return app
}
