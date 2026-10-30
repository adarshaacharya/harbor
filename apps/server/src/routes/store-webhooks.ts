import { verifyWooSignature, type WooCredentials } from '@omni/connectors'
import { catalogSources, type Db, decryptSecret, eq, inShop, shopOf } from '@omni/db'
import { type CatalogProductJob, QUEUES } from '@omni/shared'
import { Hono } from 'hono'
import type { PgBoss } from 'pg-boss'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Stores telling us a product changed: /webhooks/store/woocommerce/<source id>. Checked against the secret we gave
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

  return app
}
