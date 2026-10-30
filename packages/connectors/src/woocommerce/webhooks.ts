import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { type WooStore, wooFetch } from './api.ts'

/** Product changes the store tells us about; a variation's change arrives as its product's update. */
const TOPICS = ['product.created', 'product.updated', 'product.deleted', 'product.restored'] as const

/**
 * Adds our webhooks to the store, signed with a new secret, so product and stock changes arrive within seconds.
 * The store sends an unsigned test call to `deliveryUrl` first (`webhook_id=…`), which must answer 200.
 */
export async function addWooWebhooks(store: WooStore, deliveryUrl: string) {
  const secret = randomBytes(24).toString('base64url')
  const ids: number[] = []
  for (const topic of TOPICS) {
    const { data } = await wooFetch<{ id: number }>(store, 'webhooks', {
      method: 'POST',
      body: { name: `Shop inbox: ${topic}`, status: 'active', topic, delivery_url: deliveryUrl, secret },
    })
    ids.push(data.id)
  }
  return { secret, ids }
}

/** Removes our webhooks from the store; one already gone, or a store that can't be reached, is skipped. */
export async function removeWooWebhooks(store: WooStore, ids: number[]) {
  await Promise.allSettled(ids.map((id) => wooFetch(store, `webhooks/${id}?force=true`, { method: 'DELETE' })))
}

/** WooCommerce signs each delivery: base64 HMAC-SHA256 of the raw body with the webhook's secret. */
export function verifyWooSignature(raw: string, signature: string, secret: string) {
  const expected = createHmac('sha256', secret).update(raw).digest()
  const given = Buffer.from(signature, 'base64')
  return given.length === expected.length && timingSafeEqual(given, expected)
}
