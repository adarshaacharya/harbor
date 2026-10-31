import { zValidator } from '@hono/zod-validator'
import { fetchImages } from '@omni/connectors'
import {
  and,
  type Db,
  eq,
  getProduct,
  getWorkspace,
  isSyncedProduct,
  listProducts,
  products,
  productsSummary,
  productVariants,
  queryProducts,
  SYNCED_PRODUCT_ERROR,
  variantCosts,
} from '@omni/db'
import {
  createProductBody,
  importProductsBody,
  parseTableQuery,
  updateProductBody,
  updateVariantBody,
  variantInput,
} from '@omni/shared'
import { Hono } from 'hono'
import { z } from 'zod'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

export function productRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()

  app.get('/', async (c) => c.json(await listProducts(db)))

  // The Products table: one page, filtered, searched and sorted in the database. `q` is the table query as JSON.
  app.get(
    '/table',
    zValidator('query', z.object({ q: z.string().max(4000).optional(), stock: z.enum(['low', 'out']).optional() })),
    async (c) => {
      const { q, stock } = c.req.valid('query')
      return c.json(await queryProducts(db, parseTableQuery(q), { stock }))
    },
  )

  app.get('/summary', async (c) => c.json(await productsSummary(db)))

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

  // A spreadsheet of products (setup's "Add products"). Photos are fetched a few at a time.
  app.post('/import', can('create', 'Product'), zValidator('json', importProductsBody), async (c) => {
    const { currency } = await getWorkspace(db)
    const items = c.req.valid('json').products
    const images = await fetchImages(items.map((p) => p.imageUrls))
    await db.transaction(async (tx) => {
      for (const [i, { variants, imageUrls: _links, ...product }] of items.entries()) {
        const [created] = await tx
          .insert(products)
          .values({ ...product, currency, images: images[i] ?? [] })
          .returning({ id: products.id })
        if (!created) throw new Error('product insert failed')
        await tx.insert(productVariants).values(variants.map((v) => ({ ...v, productId: created.id })))
      }
    })
    const photos = images.reduce((n, list) => n + list.length, 0)
    const links = items.reduce((n, p) => n + p.imageUrls.length, 0)
    return c.json({ products: items.length, photos, photosSkipped: links - photos }, 201)
  })

  app.patch('/:id', can('update', 'Product'), zValidator('json', updateProductBody), async (c) => {
    const body = c.req.valid('json')
    // A synced product's details come from its sheet; photos and on/off are still the shop's to change here.
    const sheetOwned = Object.keys(body).some((k) => k !== 'active' && k !== 'images')
    if (sheetOwned && (await isSyncedProduct(db, c.req.param('id'))))
      return c.json({ error: SYNCED_PRODUCT_ERROR }, 409)
    const [updated] = await db
      .update(products)
      .set(body)
      .where(eq(products.id, c.req.param('id')))
      .returning({ id: products.id })
    if (!updated) return c.json({ error: 'Product not found' }, 404)
    return c.json(await getProduct(db, updated.id))
  })

  app.delete('/:id', can('delete', 'Product'), async (c) => {
    if (await isSyncedProduct(db, c.req.param('id'))) return c.json({ error: SYNCED_PRODUCT_ERROR }, 409)
    const [deleted] = await db
      .delete(products)
      .where(eq(products.id, c.req.param('id')))
      .returning({ id: products.id })
    if (!deleted) return c.json({ error: 'Product not found' }, 404)
    return c.body(null, 204)
  })

  app.post('/:id/variants', can('create', 'Product'), zValidator('json', variantInput), async (c) => {
    const productId = c.req.param('id')
    const product = await getProduct(db, productId)
    if (!product) return c.json({ error: 'Product not found' }, 404)
    if (product.synced) return c.json({ error: SYNCED_PRODUCT_ERROR }, 409)
    await db.insert(productVariants).values({ ...c.req.valid('json'), productId })
    return c.json(await getProduct(db, productId), 201)
  })

  app.patch('/:id/variants/:variantId', can('update', 'Product'), zValidator('json', updateVariantBody), async (c) => {
    const productId = c.req.param('id')
    if (await isSyncedProduct(db, productId)) return c.json({ error: SYNCED_PRODUCT_ERROR }, 409)
    const [updated] = await db
      .update(productVariants)
      .set(c.req.valid('json'))
      .where(and(eq(productVariants.id, c.req.param('variantId')), eq(productVariants.productId, productId)))
      .returning({ id: productVariants.id })
    if (!updated) return c.json({ error: 'Variant not found' }, 404)
    return c.json(await getProduct(db, productId))
  })

  // Cost prices: the owner's own numbers, so they stay editable on products synced from a store or sheet.
  app.get('/:id/costs', can('update', 'Product'), async (c) => c.json(await variantCosts(db, c.req.param('id'))))

  app.put(
    '/:id/variants/:variantId/cost',
    can('update', 'Product'),
    zValidator('json', z.object({ cost: z.number().nonnegative().max(9_999_999_999).nullable() })),
    async (c) => {
      const productId = c.req.param('id')
      const [updated] = await db
        .update(productVariants)
        .set({ costPrice: c.req.valid('json').cost })
        .where(and(eq(productVariants.id, c.req.param('variantId')), eq(productVariants.productId, productId)))
        .returning({ id: productVariants.id })
      if (!updated) return c.json({ error: 'Variant not found' }, 404)
      return c.json(await variantCosts(db, productId))
    },
  )

  app.delete('/:id/variants/:variantId', can('delete', 'Product'), async (c) => {
    const productId = c.req.param('id')
    if (await isSyncedProduct(db, productId)) return c.json({ error: SYNCED_PRODUCT_ERROR }, 409)
    const [deleted] = await db
      .delete(productVariants)
      .where(and(eq(productVariants.id, c.req.param('variantId')), eq(productVariants.productId, productId)))
      .returning({ id: productVariants.id })
    if (!deleted) return c.json({ error: 'Variant not found' }, 404)
    return c.json(await getProduct(db, productId))
  })

  return app
}
