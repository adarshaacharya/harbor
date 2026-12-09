import { catalogSources, type Db, decryptSecret, eq } from '@harbor/db'
import { ConnectorProblem } from './errors.ts'
import type { ShopifyStore } from './shopify/api.ts'
import { shopifyCheckout, shopifyCoupon } from './shopify/checkout.ts'
import { findShopifyOrder, shopifyRefund, storeLines } from './shopify/orders.ts'
import { shopifyCreateReturn, shopifyReceiveReturn, shopifyReturnableLines } from './shopify/returns.ts'
import { shopifyDeliveryZones } from './shopify/shipping.ts'
import { wooCheckout, wooCoupon } from './woocommerce/checkout.ts'
import { findWooOrder, wooOrderLines, wooRefund } from './woocommerce/orders.ts'
import { wooDeliveryZones } from './woocommerce/shipping.ts'

/** What the AI can do with the connected online store; WooCommerce and Shopify both do all of these now. */
export type StoreFeature = 'coupons' | 'checkout' | 'orders' | 'delivery' | 'refunds'
const SHOPIFY_FEATURES: StoreFeature[] = ['coupons', 'checkout', 'orders', 'delivery', 'refunds']

/** The online store in use (WooCommerce or Shopify), or null. Run inside the shop. */
export async function activeStore(db: Db) {
  const [source] = await db.select().from(catalogSources).where(eq(catalogSources.enabled, true)).limit(1)
  if (source?.kind !== 'woocommerce' && source?.kind !== 'shopify') return null
  return { source, kind: source.kind, creds: JSON.parse(decryptSecret(source.credentialsEncrypted)) as unknown }
}

/** Whether the shop's store can do this, for tools that only make sense with one. */
export async function hasOnlineStore(db: Db, feature: StoreFeature) {
  const store = await activeStore(db)
  if (!store) return false
  return store.kind === 'woocommerce' || SHOPIFY_FEATURES.includes(feature)
}

/** A coupon or discount code, read from the store. */
export async function storeCoupon(db: Db, code: string) {
  const store = await activeStore(db)
  if (!store) return { found: false as const, note: 'No online store is connected.' }
  return store.kind === 'shopify' ? shopifyCoupon(store.creds as ShopifyStore, code) : wooCoupon(db, code)
}

/** A pending order in the store for these items and the store's own page to pay it. */
export async function storeCheckout(
  db: Db,
  input: {
    items: { variantId: string; quantity: number }[]
    coupon?: string
    customer: { name?: string | null; phone?: string | null; email?: string | null }
    note: string
  },
) {
  const store = await activeStore(db)
  if (!store) throw new ConnectorProblem('No online store is connected.')
  if (store.kind === 'woocommerce') return wooCheckout(db, input)
  const lines = await storeLines(db, store.source.id, input.items)
  if (lines.length === 0) throw new ConnectorProblem('None of these items are sold on the online store.')
  const made = await shopifyCheckout(store.creds as ShopifyStore, { ...input, lines })
  return { ...made, skipped: input.items.length - lines.length }
}

/** An order placed on the shop's website, by its number; null when there's none. */
export async function findStoreOrder(db: Db, orderNumber: number) {
  const store = await activeStore(db)
  if (!store) return null
  return store.kind === 'shopify'
    ? findShopifyOrder(store.creds as ShopifyStore, orderNumber)
    : findWooOrder(db, orderNumber)
}

/** The store's delivery zones and fees in words, from WooCommerce or Shopify; null without an online store. */
export async function storeDeliveryZones(db: Db) {
  const store = await activeStore(db)
  if (!store) return null
  return store.kind === 'shopify'
    ? shopifyDeliveryZones(store.creds as ShopifyStore, store.source.id)
    : wooDeliveryZones(db)
}

const unreadable = new Map<string, number>()
/**
 * Whether the store's delivery fees can be read (Shopify needs an extra access). When they can't, the AI isn't given
 * the tool and answers from the shop's own delivery details. A failure is remembered for 10 minutes.
 */
export async function storeDeliveryReadable(db: Db) {
  const store = await activeStore(db)
  if (!store) return false
  if ((unreadable.get(store.source.id) ?? 0) > Date.now()) return false
  try {
    await storeDeliveryZones(db)
    return true
  } catch (err) {
    if (!(err instanceof ConnectorProblem)) throw err
    unreadable.set(store.source.id, Date.now() + 10 * 60_000)
    return false
  }
}

/** Refunds a store order the owner approved, through WooCommerce or Shopify. `key` (the approval's id) makes Shopify refund it at most once. */
export async function storeRefund(
  db: Db,
  input: { storeOrderId: number; amount: number; reason: string; key: string },
) {
  const store = await activeStore(db)
  if (!store) throw new ConnectorProblem('No online store is connected.')
  return store.kind === 'shopify' ? shopifyRefund(store.creds as ShopifyStore, input) : wooRefund(db, input)
}

/** A store order's lines that can be returned, what each cost, and when it was sent. */
export async function storeOrderLines(db: Db, storeOrderId: string) {
  const store = await activeStore(db)
  if (!store) throw new ConnectorProblem('No online store is connected.')
  return store.kind === 'shopify'
    ? shopifyReturnableLines(store.creds as ShopifyStore, storeOrderId)
    : wooOrderLines(db, Number(storeOrderId))
}

/** Records an accepted return in the store when it has returns (Shopify); null for WooCommerce, which has none. */
export async function storeCreateReturn(
  db: Db,
  input: { storeOrderId: string; items: { storeLineId: string; quantity: number }[]; reason: string },
) {
  const store = await activeStore(db)
  return store?.kind === 'shopify' ? shopifyCreateReturn(store.creds as ShopifyStore, input) : null
}

/** The items came back: the store restocks them (Shopify). */
export async function storeReceiveReturn(db: Db, externalReturnId: string) {
  const store = await activeStore(db)
  if (store?.kind === 'shopify') await shopifyReceiveReturn(store.creds as ShopifyStore, externalReturnId)
}
