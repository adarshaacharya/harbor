import { draftProductFromPhotos, groupProductPhotos, PhotoError, suggestProductDetails } from '@harbor/ai'
import { activeStore, fetchImages } from '@harbor/connectors'
import {
  and,
  asc,
  boughtTogether,
  createProduct,
  type Db,
  decidePriceSuggestion,
  eq,
  getProduct,
  getWorkspace,
  inArray,
  isNotNull,
  isSyncedProduct,
  listPriceSuggestions,
  listProducts,
  makeChanges,
  notInArray,
  PriceSuggestionError,
  productReviews,
  products,
  productsSummary,
  productVariants,
  queryProducts,
  SYNCED_PRODUCT_ERROR,
  sql,
  stockHistory,
  syncedVariantIds,
  variantCosts,
} from '@harbor/db'
import {
  createProductBody,
  importProductsBody,
  type PhotoProductDraft,
  type ProductDetailsNext,
  parseTableQuery,
  productDraftsBody,
  stocktakeBody,
  updateProductBody,
  updateVariantBody,
  variantInput,
} from '@harbor/shared'
import { readUpload, sniffImage } from '@harbor/storage'
import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { z } from 'zod'
import type { AuthEnv } from '../auth.ts'
import { can, forbidden } from '../authorize.ts'
import { modelError } from './ai.ts'

/** Products drafted from photos at once: each is one photo-model call. */
const DRAFTS_AT_ONCE = 4

export function productRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()

  app.get('/', async (c) => c.json(await listProducts(db)))

  // The Products table: one page, filtered, searched and sorted in the database. `q` is the table query as JSON.
  app.get(
    '/table',
    zValidator(
      'query',
      z.object({ q: z.string().max(4000).optional(), stock: z.enum(['low', 'out', 'soon']).optional() }),
    ),
    async (c) => {
      const { q, stock } = c.req.valid('query')
      return c.json(await queryProducts(db, parseTableQuery(q), { stock }))
    },
  )

  app.get('/summary', async (c) => c.json(await productsSummary(db)))

  app.post('/', can('create', 'Product'), zValidator('json', createProductBody), async (c) => {
    return c.json(await createProduct(db, c.req.valid('json')), 201)
  })

  // Photos the owner picked from their phone, sorted into products and drafted by the shop's photo model. Nothing
  // is saved: the owner adds prices and stock, then saves the ones they want.
  app.post('/drafts', can('create', 'Product'), zValidator('json', productDraftsBody), async (c) => {
    if (await activeStore(db)) {
      return c.json({ error: 'Products come from your connected store. Add them there.' }, 409)
    }
    const paths = c.req.valid('json').images
    const photos = await Promise.all(
      paths.map(async (path) => {
        const { bytes } = await readUpload(path)
        return { path, bytes, mimeType: sniffImage(bytes) ?? 'image/jpeg' }
      }),
    )
    const categories = (
      await db
        .selectDistinct({ category: products.category })
        .from(products)
        .where(and(eq(products.active, true), isNotNull(products.category)))
    ).flatMap((r) => (r.category ? [r.category] : []))
    try {
      const groups = await groupProductPhotos(db, photos)
      const drafts: PhotoProductDraft[] = []
      // A few at a time: one photo-model call per product.
      for (let i = 0; i < groups.length; i += DRAFTS_AT_ONCE) {
        const batch = await Promise.all(
          groups.slice(i, i + DRAFTS_AT_ONCE).map(async (group) => {
            const shots = group.flatMap((n) => (photos[n] ? [photos[n]] : []))
            const draft = await draftProductFromPhotos(db, shots.slice(0, 4), categories)
            return {
              images: shots.map((p) => p.path),
              name: draft.name,
              description: draft.description,
              category: draft.category,
              sizes: draft.sizes,
              unsure: draft.unsure,
            }
          }),
        )
        drafts.push(...batch)
      }
      return c.json(drafts)
    } catch (err) {
      if (err instanceof PhotoError) return c.json({ error: err.message }, 400)
      throw err
    }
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

  // The product page's one Save: the product's fields and its variants' together, as one change the owner can undo.
  // Adding and removing variants ride along, outside the change log as on their own routes.
  app.patch('/:id', can('update', 'Product'), zValidator('json', updateProductBody), async (c) => {
    const {
      supplierId,
      pairsWith,
      details,
      variants = [],
      addVariants = [],
      removeVariants = [],
      ...body
    } = c.req.valid('json')
    const id = c.req.param('id')
    const product = await getProduct(db, id)
    if (!product) return c.json({ error: 'Product not found' }, 404)
    const ability = c.get('ability')
    if (
      (addVariants.length && !ability.can('create', 'Product')) ||
      (removeVariants.length && !ability.can('delete', 'Product'))
    )
      return forbidden(c)
    // A synced product's details and variants come from its sheet; photos, on/off, costs and its supplier are still
    // the shop's here.
    const sheetOwned =
      Object.keys(body).some((k) => k !== 'active' && k !== 'images') ||
      variants.some((v) => Object.keys(v).some((k) => k !== 'id' && k !== 'image' && k !== 'cost')) ||
      addVariants.length > 0 ||
      removeVariants.length > 0
    if (sheetOwned && product.synced) return c.json({ error: SYNCED_PRODUCT_ERROR }, 409)
    const own = new Set(product.variants.map((v) => v.id))
    if ([...variants.map((v) => v.id), ...removeVariants].some((v) => !own.has(v)))
      return c.json({ error: 'Variant not found' }, 404)
    const images = body.images ?? product.images
    if ([...variants, ...addVariants].some((v) => v.image && !images.includes(v.image)))
      return c.json({ error: 'Pick one of the product’s photos' }, 400)
    if (product.variants.length - new Set(removeVariants).size + addVariants.length < 1)
      return c.json({ error: 'Keep at least one variant' }, 400)

    // Who the shop buys it from is a buying detail, kept outside the change log customers' details go through.
    if (supplierId !== undefined) await db.update(products).set({ supplierId }).where(eq(products.id, id))
    // What goes well with it is the shop's selling choice, so a synced product can have it too.
    if (pairsWith !== undefined) {
      const wanted = [...new Set(pairsWith)].filter((p) => p !== id)
      // Only this shop's products (row-level security), in the order picked.
      const found = wanted.length
        ? await db.select({ id: products.id }).from(products).where(inArray(products.id, wanted))
        : []
      const picks = wanted.filter((p) => found.some((f) => f.id === p))
      await db.update(products).set({ pairsWith: picks }).where(eq(products.id, id))
    }
    // What it is (fabric, fit, care) is the shop's own selling detail too, kept on synced products as well.
    if (details !== undefined) await db.update(products).set({ details }).where(eq(products.id, id))
    const made = await makeChanges(
      db,
      [
        { kind: 'product', id, set: body },
        ...variants.map(({ id: variantId, label, sku, price, compareAtPrice, stock }) => ({
          kind: 'variant' as const,
          id: variantId,
          set: { label, sku, price, compareAtPrice, stock },
        })),
      ],
      { userId: c.get('user').id, via: 'app' },
    )
    // A variant's photo and cost are the shop's own numbers, kept outside the change log as on their own routes.
    for (const { id: variantId, image, cost } of variants)
      if (image !== undefined || cost !== undefined)
        await db
          .update(productVariants)
          .set({ ...(image !== undefined ? { image } : {}), ...(cost !== undefined ? { costPrice: cost } : {}) })
          .where(and(eq(productVariants.id, variantId), eq(productVariants.productId, id)))
    if (removeVariants.length)
      await db
        .delete(productVariants)
        .where(and(eq(productVariants.productId, id), inArray(productVariants.id, removeVariants)))
    if (addVariants.length)
      await db
        .insert(productVariants)
        .values(addVariants.map(({ cost, ...v }) => ({ ...v, costPrice: cost, productId: id })))
    const saved = await getProduct(db, id)
    if (!saved) return c.json({ error: 'Product not found' }, 404)
    // The save's batch, for its Undo.
    return c.json({ ...saved, ...(made.changed ? { changeId: made.batchId } : {}) })
  })

  // "Fill in details": the AI reads the product's words and first photo and suggests its details; nothing is saved.
  app.post('/:id/details/suggest', can('update', 'Product'), async (c) => {
    try {
      return c.json(await suggestProductDetails(db, c.req.param('id')))
    } catch (err) {
      return c.json({ error: modelError(err) }, 502)
    }
  })

  // The next product for sale with no details yet (after the ones skipped), and how many have them.
  app.get(
    '/details/next',
    can('read', 'Product'),
    zValidator('query', z.object({ skip: z.string().max(4000).optional() })),
    async (c) => {
      const skip = (c.req.valid('query').skip ?? '').split(',').filter((id) => /^[0-9a-f-]{36}$/.test(id))
      const [counts] = await db
        .select({
          total: sql<number>`count(*)::int`,
          done: sql<number>`(count(*) filter (where ${products.details} <> '{}'::jsonb))::int`,
        })
        .from(products)
        .where(eq(products.active, true))
      const [next] = await db
        .select({ id: products.id })
        .from(products)
        .where(
          and(
            eq(products.active, true),
            sql`${products.details} = '{}'::jsonb`,
            skip.length ? notInArray(products.id, skip) : undefined,
          ),
        )
        .orderBy(asc(products.createdAt))
        .limit(1)
      const product = next ? await getProduct(db, next.id) : null
      return c.json({
        product: product ?? null,
        done: counts?.done ?? 0,
        total: counts?.total ?? 0,
      } satisfies ProductDetailsNext)
    },
  )

  // Products its customers bought in the same order, for picking what goes well with it.
  app.get('/:id/bought-together', can('read', 'Product'), async (c) => {
    const rows = await boughtTogether(db, [c.req.param('id')])
    return c.json(rows.slice(0, 10).map((r) => ({ productId: r.other, orders: r.orders })))
  })

  // What customers said about it in chat, newest first, with the average.
  app.get('/:id/reviews', can('read', 'Product'), async (c) => c.json(await productReviews(db, c.req.param('id'))))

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

  // Which photo shows an option. Allowed on synced products too: photos are the shop's own here.
  app.put(
    '/:id/variants/:variantId/photo',
    can('update', 'Product'),
    zValidator('json', z.object({ image: z.string().max(500).nullable() })),
    async (c) => {
      const productId = c.req.param('id')
      const { image } = c.req.valid('json')
      const product = await getProduct(db, productId)
      if (!product) return c.json({ error: 'Product not found' }, 404)
      if (image && !product.images.includes(image)) return c.json({ error: 'Pick one of the product’s photos' }, 400)
      const [updated] = await db
        .update(productVariants)
        .set({ image })
        .where(and(eq(productVariants.id, c.req.param('variantId')), eq(productVariants.productId, productId)))
        .returning({ id: productVariants.id })
      if (!updated) return c.json({ error: 'Variant not found' }, 404)
      return c.json(await getProduct(db, productId))
    },
  )

  app.patch('/:id/variants/:variantId', can('update', 'Product'), zValidator('json', updateVariantBody), async (c) => {
    const productId = c.req.param('id')
    if (await isSyncedProduct(db, productId)) return c.json({ error: SYNCED_PRODUCT_ERROR }, 409)
    const variantId = c.req.param('variantId')
    const [found] = await db
      .select({ id: productVariants.id })
      .from(productVariants)
      .where(and(eq(productVariants.id, variantId), eq(productVariants.productId, productId)))
    if (!found) return c.json({ error: 'Variant not found' }, 404)
    const made = await makeChanges(db, [{ kind: 'variant', id: variantId, set: c.req.valid('json') }], {
      userId: c.get('user').id,
      via: 'app',
    })
    return c.json({ ...(await getProduct(db, productId)), ...(made.changed ? { changeId: made.batchId } : {}) })
  })

  // Prices a routine suggested (Palisade's repricing cards), waiting for the owner.
  app.get('/price-ideas', can('update', 'Product'), async (c) => c.json(await listPriceSuggestions(db)))
  app.post('/price-ideas/:id/:answer{apply|dismiss}', can('update', 'Product'), async (c) => {
    try {
      const made = await decidePriceSuggestion(
        db,
        c.req.param('id'),
        c.req.param('answer') === 'apply',
        c.get('user').id,
      )
      return c.json(made)
    } catch (err) {
      if (err instanceof PriceSuggestionError) return c.json({ error: err.message }, 409)
      throw err
    }
  })

  // A stocktake (Prediko's): every option the owner counted, applied as one change they can undo. Options whose
  // count matches are left alone; ones synced from a store or sheet are skipped, since their stock comes from there.
  app.post('/stocktake', can('update', 'Product'), zValidator('json', stocktakeBody), async (c) => {
    const { counts } = c.req.valid('json')
    const synced = await syncedVariantIds(
      db,
      counts.map((n) => n.variantId),
    )
    const made = await makeChanges(
      db,
      counts
        .filter((n) => !synced.has(n.variantId))
        .map((n) => ({ kind: 'variant' as const, id: n.variantId, set: { stock: n.stock } })),
      { userId: c.get('user').id, via: 'app', stockReason: 'count' },
    )
    return c.json({ changed: made.changed, skipped: synced.size, ...(made.changed ? { changeId: made.batchId } : {}) })
  })

  // Cost prices: the owner's own numbers, so they stay editable on products synced from a store or sheet.
  // Every stock change of the product's options, with why (a sale, a return, a count, a store sync).
  app.get('/:id/stock-history', can('read', 'Product'), async (c) => c.json(await stockHistory(db, c.req.param('id'))))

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
