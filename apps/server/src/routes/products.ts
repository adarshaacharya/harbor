import { zValidator } from '@hono/zod-validator'
import { assertPublicUrl } from '@omni/ai'
import { and, type Db, eq, getProduct, getWorkspace, listProducts, products, productVariants } from '@omni/db'
import { createProductBody, importProductsBody, updateProductBody, updateVariantBody, variantInput } from '@omni/shared'
import { saveUpload, sniffImage } from '@omni/storage'
import { Hono } from 'hono'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

const MAX_IMAGE_BYTES = 8 * 1024 * 1024

/**
 * Downloads a photo link from a spreadsheet into /uploads. Only public addresses (each redirect is checked again),
 * only real images, at most 8 MB; anything else is skipped and the product is imported without it.
 */
async function fetchImage(raw: string) {
  try {
    let url = await assertPublicUrl(raw)
    for (let hop = 0; hop < 4; hop++) {
      const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(10_000) })
      const next = res.headers.get('location')
      if (res.status >= 300 && res.status < 400 && next) {
        url = await assertPublicUrl(new URL(next, url).href)
        continue
      }
      if (!res.ok || Number(res.headers.get('content-length') ?? 0) > MAX_IMAGE_BYTES) return null
      const bytes = new Uint8Array(await res.arrayBuffer())
      const type = bytes.byteLength <= MAX_IMAGE_BYTES ? sniffImage(bytes) : null
      return type ? await saveUpload(bytes, type) : null
    }
  } catch {
    // A broken or unsafe link only costs that photo.
  }
  return null
}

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

  // A spreadsheet of products (setup's "Add products"). Photos are fetched a few at a time.
  app.post('/import', can('create', 'Product'), zValidator('json', importProductsBody), async (c) => {
    const { currency } = await getWorkspace(db)
    const items = c.req.valid('json').products
    const images: string[][] = []
    for (let i = 0; i < items.length; i += 6) {
      const batch = items.slice(i, i + 6)
      const fetched = await Promise.all(
        batch.map(async (p) => (await Promise.all(p.imageUrls.map(fetchImage))).filter((u): u is string => Boolean(u))),
      )
      images.push(...fetched)
    }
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
    const [updated] = await db
      .update(products)
      .set(c.req.valid('json'))
      .where(eq(products.id, c.req.param('id')))
      .returning({ id: products.id })
    if (!updated) return c.json({ error: 'Product not found' }, 404)
    return c.json(await getProduct(db, updated.id))
  })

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

  app.delete('/:id/variants/:variantId', can('delete', 'Product'), async (c) => {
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
