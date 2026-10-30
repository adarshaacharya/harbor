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
} from '@omni/db'
import type { CatalogPushJob } from '@omni/shared'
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
      return
    }
    if (!order.externalOrderId) return
    const status = job.event === 'order.fulfilled' ? 'completed' : job.event === 'order.cancelled' ? 'cancelled' : null
    if (status) {
      await wooFetch(store, `orders/${order.externalOrderId}`, { method: 'PUT', body: { status } })
    } else if (job.event === 'order.paid') {
      await wooFetch(store, `orders/${order.externalOrderId}`, { method: 'PUT', body: { set_paid: true } })
    }
  } catch (err) {
    if (err instanceof ConnectorProblem) {
      await db
        .update(catalogSources)
        .set({ lastError: `Order #${order.number} didn’t reach the store: ${err.message}` })
        .where(eq(catalogSources.id, source.id))
    }
    throw err
  }
}
