import {
  productOfInventoryItem,
  type ShopifyStore,
  shopifyOrderVisitor,
  verifyShopifySignature,
  verifyWooSignature,
  type WooCredentials,
} from '@harbor/connectors'
import { catalogSources, type Db, decryptSecret, eq, inShop, shopOf, sitePurchases } from '@harbor/db'
import { type CatalogProductJob, QUEUES } from '@harbor/shared'
import { Hono } from 'hono'
import type { PgBoss } from 'pg-boss'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Stores telling us a product changed (and Shopify, a new order): /webhooks/store/<woocommerce|shopify>/<source id>. Checked against the secret we gave
 * the store, then that one product syncs in the worker. Answers fast; the store retries on errors.
 */
export function storeWebhookRoutes({ db, boss }: { db: Db; boss: PgBoss }) {
  const app = new Hono()

  app.post('/woocommerce/:sourceId', async (c) => {
    const raw = await c.req.text()
    const signature = c.req.header('x-wc-webhook-signature')
    // The store's test call when a webhook is added: unsigned, just its id.
    if (!signature) return /^webhook_id=\d+$/.test(raw) ? c.text('OK') : c.text('Unsigned', 401)
    const sourceId = c.req.param('sourceId')
    if (!UUID.test(sourceId)) return c.notFound()
    const shopId = await shopOf(db, catalogSources, sourceId)
    if (!shopId) return c.notFound()

    const job = await inShop(shopId, async () => {
      const [source] = await db.select().from(catalogSources).where(eq(catalogSources.id, sourceId))
      if (source?.kind !== 'woocommerce') return 'gone'
      const creds = JSON.parse(decryptSecret(source.credentialsEncrypted)) as WooCredentials
      if (!creds.webhooks || !verifyWooSignature(raw, signature, creds.webhooks.secret)) return 'unsigned'
      let body: { id?: number; parent_id?: number }
      try {
        body = JSON.parse(raw)
      } catch {
        return 'unsigned'
      }
      // A variation's change comes with its product as parent.
      const productId = body.parent_id || body.id
      return productId ? ({ shopId, sourceId, productId: String(productId) } satisfies CatalogProductJob) : null
    })
    if (job === 'gone') return c.notFound()
    if (job === 'unsigned') return c.text('Invalid signature', 401)
    if (job) await boss.send(QUEUES.catalogProduct, job, { retryLimit: 3, retryDelay: 30 })
    return c.text('OK')
  })

  // Shopify: signed with the app's client secret. A stock change names an inventory item, so its product is
  // looked up first; if that fails the 15-minute sync still covers it.
  app.post('/shopify/:sourceId', async (c) => {
    const raw = await c.req.text()
    const signature = c.req.header('x-shopify-hmac-sha256')
    if (!signature) return c.text('Unsigned', 401)
    const sourceId = c.req.param('sourceId')
    if (!UUID.test(sourceId)) return c.notFound()
    const shopId = await shopOf(db, catalogSources, sourceId)
    if (!shopId) return c.notFound()

    const job = await inShop(shopId, async () => {
      const [source] = await db.select().from(catalogSources).where(eq(catalogSources.id, sourceId))
      if (source?.kind !== 'shopify' || !source.enabled) return 'gone'
      const store = JSON.parse(decryptSecret(source.credentialsEncrypted)) as ShopifyStore
      if (!store.clientSecret || !verifyShopifySignature(raw, signature, store.clientSecret)) return 'unsigned'
      let body: {
        id?: number
        inventory_item_id?: number
        total_price?: string
        note_attributes?: { name?: string; value?: unknown }[]
      }
      try {
        body = JSON.parse(raw)
      } catch {
        return 'unsigned'
      }
      // A new order: when the website chat's visitor id rode on the cart, it counts as that visitor's purchase.
      if (c.req.header('x-shopify-topic') === 'orders/create') {
        const visitorId = shopifyOrderVisitor(body)
        if (visitorId && body.id)
          await db
            .insert(sitePurchases)
            .values({
              visitorId,
              source: 'shopify',
              orderRef: String(body.id),
              total: body.total_price ? Number(body.total_price) : null,
            })
            .onConflictDoNothing()
        return null
      }
      const productId = body.inventory_item_id
        ? await productOfInventoryItem(store, body.inventory_item_id).catch(() => null)
        : body.id
          ? String(body.id)
          : null
      return productId ? ({ shopId, sourceId, productId: String(productId) } satisfies CatalogProductJob) : null
    })
    // Shopify stops sending after repeated failures, so a source that's gone or switched off still gets a 200.
    if (job === 'unsigned') return c.text('Invalid signature', 401)
    if (job && job !== 'gone') await boss.send(QUEUES.catalogProduct, job, { retryLimit: 3, retryDelay: 30 })
    return c.text('OK')
  })

  return app
}
