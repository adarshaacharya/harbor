import { createHmac, timingSafeEqual } from 'node:crypto'
import { ConnectorProblem } from '../errors.ts'
import { type ShopifyStore, shopifyQuery } from './api.ts'

/** Product and stock changes Shopify tells us about. A stock change names an inventory item, not a product. */
const TOPICS = ['PRODUCTS_CREATE', 'PRODUCTS_UPDATE', 'PRODUCTS_DELETE', 'INVENTORY_LEVELS_UPDATE'] as const

/**
 * Subscribes our address to the store's product and stock changes, so they arrive within seconds. Shopify signs
 * each delivery with the app's client secret, so only a Dev Dashboard app (not an Admin API token) can have them.
 */
export async function addShopifyWebhooks(store: ShopifyStore, uri: string) {
  if (!store.clientSecret) return undefined
  const ids: string[] = []
  for (const topic of TOPICS) {
    const d = await shopifyQuery<{
      webhookSubscriptionCreate: { webhookSubscription: { id: string } | null; userErrors: { message: string }[] }
    }>(
      store,
      `mutation($topic: WebhookSubscriptionTopic!, $sub: WebhookSubscriptionInput!) {
        webhookSubscriptionCreate(topic: $topic, webhookSubscription: $sub) { webhookSubscription { id } userErrors { message } } }`,
      { topic, sub: { uri, format: 'JSON' } },
    )
    const made = d.webhookSubscriptionCreate.webhookSubscription
    if (!made) {
      await removeShopifyWebhooks(store, ids)
      throw new ConnectorProblem(`Shopify: ${d.webhookSubscriptionCreate.userErrors.map((e) => e.message).join('; ')}`)
    }
    ids.push(made.id)
  }
  return { ids }
}

/** Removes our subscriptions; one already gone, or a store that can't be reached, is skipped. */
export async function removeShopifyWebhooks(store: ShopifyStore, ids: string[]) {
  await Promise.allSettled(
    ids.map((id) =>
      shopifyQuery(
        store,
        'mutation($id: ID!) { webhookSubscriptionDelete(id: $id) { deletedWebhookSubscriptionId } }',
        {
          id,
        },
      ),
    ),
  )
}

/** Shopify signs each delivery: base64 HMAC-SHA256 of the raw body with the app's client secret. */
export function verifyShopifySignature(raw: string, signature: string, secret: string) {
  const expected = createHmac('sha256', secret).update(raw).digest()
  const given = Buffer.from(signature, 'base64')
  return given.length === expected.length && timingSafeEqual(given, expected)
}

/** Which product a stock change (by inventory item) belongs to. */
export async function productOfInventoryItem(store: ShopifyStore, inventoryItemId: number) {
  const d = await shopifyQuery<{ inventoryItem: { variant: { product: { id: string } } | null } | null }>(
    store,
    'query($id: ID!) { inventoryItem(id: $id) { variant { product { id } } } }',
    { id: `gid://shopify/InventoryItem/${inventoryItemId}` },
  )
  return d.inventoryItem?.variant?.product.id.split('/').pop() ?? null
}
