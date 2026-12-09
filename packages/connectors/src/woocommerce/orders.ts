import {
  catalogSources,
  type Db,
  decryptSecret,
  eq,
  inArray,
  orderItems,
  orders,
  products,
  productVariants,
} from '@harbor/db'
import { type CatalogPushJob, formatMoney } from '@harbor/shared'
import { logCatalogEvent } from '../activity.ts'
import { ConnectorProblem } from '../errors.ts'
import { type WooStore, wooFetch } from './api.ts'

type Source = typeof catalogSources.$inferSelect

/**
 * Keeps the store in step with a chat order: once confirmed it's created in WooCommerce as "processing" (the store
 * takes the stock off, and the next sync brings that back here); shipping or cancelling it here updates it there.
 * Items that didn't come from the store are left out with a note. Run inside the shop; throws so the job is retried.
 */
export async function pushWooOrder(db: Db, source: Source, job: CatalogPushJob) {
  const [order] = await db.select().from(orders).where(eq(orders.id, job.orderId))
  if (!order) return
  const store = JSON.parse(decryptSecret(source.credentialsEncrypted)) as WooStore
  try {
    if (job.event === 'order.confirmed' && !order.externalOrderId) {
      const items = await db.select().from(orderItems).where(eq(orderItems.orderId, order.id))
      const ids = items.map((i) => i.variantId).filter((id): id is string => Boolean(id))
      const synced = ids.length
        ? await db
            .select({
              id: productVariants.id,
              variant: productVariants.externalId,
              product: products.externalId,
              sourceId: products.sourceId,
            })
            .from(productVariants)
            .innerJoin(products, eq(products.id, productVariants.productId))
            .where(inArray(productVariants.id, ids))
        : []
      const lines = items.flatMap((i) => {
        const v = synced.find((s) => s.id === i.variantId && s.sourceId === source.id)
        if (!v?.product || !v.variant) return []
        return [
          {
            product_id: Number(v.product),
            // A simple product's only size carries the product's own id.
            ...(v.variant !== v.product ? { variation_id: Number(v.variant) } : {}),
            quantity: i.quantity,
          },
        ]
      })
      if (lines.length === 0) return
      const [first, ...rest] = (order.customerName ?? '').trim().split(/\s+/)
      const { data } = await wooFetch<{ id: number; number: string }>(store, 'orders', {
        method: 'POST',
        body: {
          status: 'processing',
          set_paid: order.paymentStatus === 'paid',
          payment_method_title: order.paymentMethod || 'Chat order',
          customer_note: `Chat order #${order.number}${lines.length < items.length ? ' (some items not from the store)' : ''}`,
          billing: {
            first_name: first ?? '',
            last_name: rest.join(' '),
            phone: order.phone ?? '',
            address_1: order.address ?? '',
            city: order.city ?? '',
          },
          shipping: {
            first_name: first ?? '',
            last_name: rest.join(' '),
            address_1: order.address ?? '',
            city: order.city ?? '',
          },
          line_items: lines,
          meta_data: [{ key: 'chat_order_number', value: String(order.number) }],
        },
      })
      await db
        .update(orders)
        .set({ externalOrderId: String(data.id) })
        .where(eq(orders.id, order.id))
      await logCatalogEvent(db, {
        sourceId: source.id,
        kind: 'order',
        orderId: order.id,
        title: `Order #${order.number} sent to the store`,
        detail: `Store order #${data.number} · ${items.map((i) => `${i.quantity}× ${i.productName}`).join(', ')}`,
      })
      return
    }
    if (!order.externalOrderId) return
    const status = job.event === 'order.fulfilled' ? 'completed' : job.event === 'order.cancelled' ? 'cancelled' : null
    const body = status ? { status } : job.event === 'order.paid' ? { set_paid: true } : null
    if (body) {
      await wooFetch(store, `orders/${order.externalOrderId}`, { method: 'PUT', body })
      await logCatalogEvent(db, {
        sourceId: source.id,
        kind: 'order',
        orderId: order.id,
        title: `Order #${order.number} marked ${status ?? 'paid'} in the store`,
      })
    }
  } catch (err) {
    if (err instanceof ConnectorProblem) {
      await logCatalogEvent(db, {
        sourceId: source.id,
        kind: 'order',
        level: 'error',
        orderId: order.id,
        title: `Order #${order.number} didn’t reach the store`,
        detail: `${err.message} It will try again.`,
      })
      await db
        .update(catalogSources)
        .set({ lastError: `Order #${order.number} didn’t reach the store: ${err.message}` })
        .where(eq(catalogSources.id, source.id))
    }
    throw err
  }
}

type WooOrder = {
  id: number
  number: string
  /** The key in the "order received" page's link, known only to the buyer's browser. */
  order_key?: string
  status: string
  currency: string
  total: string
  date_created: string
  date_paid: string | null
  payment_method: string
  payment_method_title: string
  billing: { phone: string; email: string }
  shipping: { city: string }
  line_items: { id: number; name: string; quantity: number; price: number; total: string }[]
  meta_data: { key: string; value: unknown }[]
  date_completed?: string | null
}

/** WooCommerce's order statuses, as the customer hears them. */
const WOO_STATUS: Record<string, string> = {
  pending: 'waiting for payment',
  processing: 'confirmed, being prepared',
  'on-hold': 'on hold, waiting for the shop to check the payment',
  completed: 'completed (sent or delivered)',
  cancelled: 'cancelled',
  refunded: 'refunded',
  failed: 'payment failed',
  draft: 'not placed yet',
}

/** What the customer may hear about a store order: no phone, email or full address. */
export type StoreOrderView = {
  orderNumber: number
  status: string
  items: string[]
  total: string
  payment: string
  deliveryTown: string | null
  placedAt: string
  cancelReason: null
  tracking: { courier: string | null; number: string | null; link: string | null } | null
  /** Where the order lives, for the AI's own wording. */
  source: 'online store'
}

/**
 * An order placed on the shop's WooCommerce website, by its number: whose it is (phone, email) and what the
 * customer may hear. Null without a connected store or when the store has no such order. Run inside the shop.
 */
export async function findWooOrder(db: Db, orderNumber: number) {
  const [source] = await db.select().from(catalogSources).where(eq(catalogSources.enabled, true)).limit(1)
  if (source?.kind !== 'woocommerce' || !source.enabled) return null
  const store = JSON.parse(decryptSecret(source.credentialsEncrypted)) as WooStore
  let order: WooOrder | undefined
  try {
    order = (await wooFetch<WooOrder>(store, `orders/${orderNumber}`)).data
  } catch (err) {
    if (!(err instanceof ConnectorProblem && err.status === 404)) throw err
  }
  // Stores with custom order numbers: look it up by number instead of id.
  if (!order || String(order.number) !== String(orderNumber)) {
    const { data } = await wooFetch<WooOrder[]>(store, `orders?search=${orderNumber}&per_page=5`)
    order = data.find((o) => String(o.number) === String(orderNumber))
  }
  if (!order) return null
  const money = (n: string) => formatMoney(Number(n), order.currency)
  // The Shipment Tracking extension keeps tracking in the order's meta.
  const track = order.meta_data.find((m) => m.key === '_wc_shipment_tracking_items')?.value as
    | {
        tracking_provider?: string
        custom_tracking_provider?: string
        tracking_number?: string
        custom_tracking_link?: string
      }[]
    | undefined
  const t = track?.[0]
  const view: StoreOrderView = {
    orderNumber,
    status: WOO_STATUS[order.status] ?? order.status,
    items: order.line_items.map((l) => `${l.quantity} × ${l.name}`),
    total: money(order.total),
    // WooCommerce stamps date_paid when an order moves to processing, cash on delivery too; only a real
    // online payment method counts as paid.
    payment: order.date_paid && order.payment_method && order.payment_method !== 'cod' ? 'paid' : 'not paid yet',
    deliveryTown: order.shipping.city || null,
    placedAt: order.date_created.slice(0, 10),
    cancelReason: null,
    tracking: t
      ? {
          courier: t.custom_tracking_provider || t.tracking_provider || null,
          number: t.tracking_number || null,
          link: t.custom_tracking_link || null,
        }
      : null,
    source: 'online store',
  }
  return { phone: order.billing.phone || null, email: order.billing.email || null, view, storeOrderId: order.id }
}

/**
 * Refunds a store order after the owner approved it: back through the payment gateway when it can refund
 * automatically, else only recorded in the store (the owner pays it back). The store restocks the items.
 */
/**
 * An order a website chat visitor reached the "order received" page for, checked with the store: its id and the key
 * from that page's link must match, so nobody can claim another's order. Null when it doesn't, or there's no store.
 */
export async function wooOrderWithKey(db: Db, orderId: string, key: string) {
  const [source] = await db.select().from(catalogSources).where(eq(catalogSources.enabled, true)).limit(1)
  if (source?.kind !== 'woocommerce') return null
  const store = JSON.parse(decryptSecret(source.credentialsEncrypted)) as WooStore
  const order = await wooFetch<WooOrder>(store, `orders/${orderId}`)
    .then((r) => r.data)
    .catch(() => null)
  if (!order?.order_key || order.order_key !== key) return null
  return { id: String(order.id), total: Number(order.total) }
}

export async function wooRefund(db: Db, input: { storeOrderId: number; amount: number; reason: string }) {
  const [source] = await db.select().from(catalogSources).where(eq(catalogSources.enabled, true)).limit(1)
  if (source?.kind !== 'woocommerce' || !source.enabled) throw new ConnectorProblem('No online store is connected.')
  const store = JSON.parse(decryptSecret(source.credentialsEncrypted)) as WooStore
  const body = { amount: input.amount.toFixed(2), reason: input.reason.slice(0, 200) }
  try {
    await wooFetch(store, `orders/${input.storeOrderId}/refunds`, {
      method: 'POST',
      body: { ...body, api_refund: true },
    })
    return { via: 'gateway' as const }
  } catch (err) {
    // Cash on delivery, bank transfer and many gateways can't refund on their own: record it instead.
    if (!(err instanceof ConnectorProblem) || (err.status ?? 0) >= 500) throw err
    await wooFetch(store, `orders/${input.storeOrderId}/refunds`, {
      method: 'POST',
      body: { ...body, api_refund: false },
    })
    return { via: 'recorded' as const }
  }
}

/**
 * A store order's lines for a return: what each cost after discounts, and when it was completed (sent). Woo has no
 * returns of its own, so returned amounts are kept by us.
 */
export async function wooOrderLines(db: Db, storeOrderId: number) {
  const [source] = await db.select().from(catalogSources).where(eq(catalogSources.enabled, true)).limit(1)
  if (source?.kind !== 'woocommerce') throw new ConnectorProblem('No online store is connected.')
  const store = JSON.parse(decryptSecret(source.credentialsEncrypted)) as WooStore
  const { data: order } = await wooFetch<WooOrder>(store, `orders/${storeOrderId}`)
  return {
    currency: order.currency,
    shippedAt: order.status === 'completed' && order.date_completed ? new Date(`${order.date_completed}Z`) : null,
    lines: order.line_items.map((l) => ({
      storeLineId: String(l.id),
      name: l.name,
      variant: '',
      quantity: l.quantity,
      unitPrice: l.quantity ? Number(l.total) / l.quantity : l.price,
    })),
  }
}
