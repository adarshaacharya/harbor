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
import type { StoreOrderView } from '../woocommerce/orders.ts'
import { type ShopifyStore, shopifyQuery } from './api.ts'

type Source = typeof catalogSources.$inferSelect
type UserError = { field: string[] | null; message: string }

const gid = (kind: string, id: string) => (id.startsWith('gid://') ? id : `gid://shopify/${kind}/${id}`)

/** Shopify answers mutation mistakes as userErrors with a 200; they're the owner's to fix, so say them. */
function check(errors: UserError[] | undefined) {
  if (errors?.length) throw new ConnectorProblem(`Shopify: ${errors.map((e) => e.message).join('; ')}`)
}

/** The store's own country, for addresses typed in chat without one. */
async function storeCountry(store: ShopifyStore) {
  const d = await shopifyQuery<{ shop: { billingAddress: { countryCodeV2: string | null } } }>(
    store,
    'query { shop { billingAddress { countryCodeV2 } } }',
  )
  return d.shop.billingAddress.countryCodeV2 ?? undefined
}

/** A chat order's items that came from this store, as Shopify variant ids. */
export async function storeLines(db: Db, sourceId: string, items: { variantId: string | null; quantity: number }[]) {
  const ids = items.map((i) => i.variantId).filter((id): id is string => Boolean(id))
  const synced = ids.length
    ? await db
        .select({ id: productVariants.id, variant: productVariants.externalId, sourceId: products.sourceId })
        .from(productVariants)
        .innerJoin(products, eq(products.id, productVariants.productId))
        .where(inArray(productVariants.id, ids))
    : []
  return items.flatMap((i) => {
    const v = synced.find((s) => s.id === i.variantId && s.sourceId === sourceId)
    return v?.variant ? [{ variantId: gid('ProductVariant', v.variant), quantity: i.quantity }] : []
  })
}

/**
 * Keeps Shopify in step with a chat order: once confirmed it's created there (stock comes off, obeying the store's
 * oversell setting); shipping, paying or cancelling it here does the same there. Items not from the store are left
 * out. Run inside the shop; throws so the job is retried.
 */
export async function pushShopifyOrder(db: Db, source: Source, job: CatalogPushJob) {
  const [order] = await db.select().from(orders).where(eq(orders.id, job.orderId))
  if (!order) return
  const store = JSON.parse(decryptSecret(source.credentialsEncrypted)) as ShopifyStore
  try {
    if (job.event === 'order.confirmed' && !order.externalOrderId) {
      const items = await db.select().from(orderItems).where(eq(orderItems.orderId, order.id))
      const lines = await storeLines(db, source.id, items)
      if (lines.length === 0) return
      const [firstName, ...rest] = (order.customerName ?? '').trim().split(/\s+/)
      const address = {
        firstName: firstName || undefined,
        lastName: rest.join(' ') || firstName || 'Customer',
        address1: order.address || undefined,
        city: order.city || undefined,
        phone: order.phone || undefined,
        countryCode: await storeCountry(store),
      }
      const d = await shopifyQuery<{
        orderCreate: { order: { id: string; name: string } | null; userErrors: UserError[] }
      }>(
        store,
        `mutation($order: OrderCreateOrderInput!, $options: OrderCreateOptionsInput) {
          orderCreate(order: $order, options: $options) { order { id name } userErrors { field message } } }`,
        {
          order: {
            lineItems: lines,
            financialStatus: order.paymentStatus === 'paid' ? 'PAID' : 'PENDING',
            shippingAddress: address,
            billingAddress: address,
            phone: order.phone || undefined,
            note: `Chat order #${order.number}${lines.length < items.length ? ' (some items not from the store)' : ''}`,
            tags: ['chat-order'],
            sourceName: 'chat',
          },
          options: { inventoryBehaviour: 'DECREMENT_OBEYING_POLICY', sendReceipt: false },
        },
      )
      check(d.orderCreate.userErrors)
      const made = d.orderCreate.order
      if (!made) throw new ConnectorProblem('Shopify didn’t create the order.')
      await db
        .update(orders)
        .set({ externalOrderId: made.id.split('/').pop() })
        .where(eq(orders.id, order.id))
      await logCatalogEvent(db, {
        sourceId: source.id,
        kind: 'order',
        orderId: order.id,
        title: `Order #${order.number} sent to the store`,
        detail: `Store order ${made.name} · ${items.map((i) => `${i.quantity}× ${i.productName}`).join(', ')}`,
      })
      return
    }
    if (!order.externalOrderId) return
    const id = gid('Order', order.externalOrderId)
    let done: string | null = null
    if (job.event === 'order.paid') {
      const d = await shopifyQuery<{ orderMarkAsPaid: { userErrors: UserError[] } }>(
        store,
        'mutation($id: ID!) { orderMarkAsPaid(input: { id: $id }) { userErrors { field message } } }',
        { id },
      )
      check(d.orderMarkAsPaid.userErrors)
      done = 'paid'
    } else if (job.event === 'order.cancelled') {
      const d = await shopifyQuery<{ orderCancel: { orderCancelUserErrors: UserError[] } }>(
        store,
        `mutation($id: ID!) { orderCancel(orderId: $id, reason: CUSTOMER, restock: true, notifyCustomer: false) {
          orderCancelUserErrors { field message } } }`,
        { id },
      )
      check(d.orderCancel.orderCancelUserErrors)
      done = 'cancelled'
    } else if (job.event === 'order.fulfilled') {
      // Shipping means fulfilling each of the order's open fulfillment orders.
      const f = await shopifyQuery<{
        order: { fulfillmentOrders: { nodes: { id: string; status: string }[] } } | null
      }>(store, 'query($id: ID!) { order(id: $id) { fulfillmentOrders(first: 10) { nodes { id status } } } }', { id })
      const open = (f.order?.fulfillmentOrders.nodes ?? []).filter(
        (n) => n.status === 'OPEN' || n.status === 'IN_PROGRESS',
      )
      if (open.length) {
        const d = await shopifyQuery<{ fulfillmentCreate: { userErrors: UserError[] } }>(
          store,
          `mutation($f: FulfillmentInput!) { fulfillmentCreate(fulfillment: $f) { userErrors { field message } } }`,
          {
            f: { notifyCustomer: false, lineItemsByFulfillmentOrder: open.map((n) => ({ fulfillmentOrderId: n.id })) },
          },
        )
        check(d.fulfillmentCreate.userErrors)
      }
      done = 'fulfilled'
    }
    if (done) {
      await logCatalogEvent(db, {
        sourceId: source.id,
        kind: 'order',
        orderId: order.id,
        title: `Order #${order.number} marked ${done} in the store`,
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

type ShopifyOrder = {
  id: string
  name: string
  createdAt: string
  cancelledAt: string | null
  displayFinancialStatus: string | null
  displayFulfillmentStatus: string
  email: string | null
  phone: string | null
  shippingAddress: { city: string | null; phone: string | null } | null
  billingAddress: { phone: string | null } | null
  totalPriceSet: { shopMoney: { amount: string; currencyCode: string } }
  lineItems: { nodes: { title: string; quantity: number }[] }
  fulfillments: { trackingInfo: { company: string | null; number: string | null; url: string | null }[] }[]
}

/** Shopify's fulfillment statuses, as the customer hears them. */
const FULFILLMENT: Record<string, string> = {
  UNFULFILLED: 'confirmed, being prepared',
  PARTIALLY_FULFILLED: 'partly sent',
  FULFILLED: 'sent',
  IN_PROGRESS: 'being prepared',
  ON_HOLD: 'on hold',
  SCHEDULED: 'scheduled',
  PENDING_FULFILLMENT: 'being prepared',
  RESTOCKED: 'returned',
}

/**
 * An order placed on the shop's Shopify website, by its number (#1001): whose it is (phone, email) and what the
 * customer may hear. Null when there's no such order. Run inside the shop.
 */
export async function findShopifyOrder(store: ShopifyStore, orderNumber: number) {
  const d = await shopifyQuery<{ orders: { nodes: ShopifyOrder[] } }>(
    store,
    `query($q: String!) { orders(first: 1, query: $q) { nodes {
      id name createdAt cancelledAt displayFinancialStatus displayFulfillmentStatus email phone
      shippingAddress { city phone }
      billingAddress { phone }
      totalPriceSet { shopMoney { amount currencyCode } }
      lineItems(first: 20) { nodes { title quantity } }
      fulfillments(first: 5) { trackingInfo(first: 1) { company number url } }
    } } }`,
    { q: `name:#${orderNumber}` },
  )
  const order = d.orders.nodes.find((o) => o.name.replace(/^#/, '') === String(orderNumber))
  if (!order) return null
  const money = order.totalPriceSet.shopMoney
  const t = order.fulfillments.flatMap((f) => f.trackingInfo)[0]
  const view: StoreOrderView = {
    orderNumber,
    status: order.cancelledAt
      ? 'cancelled'
      : order.displayFinancialStatus === 'REFUNDED'
        ? 'refunded'
        : (FULFILLMENT[order.displayFulfillmentStatus] ?? order.displayFulfillmentStatus.toLowerCase()),
    items: order.lineItems.nodes.map((l) => `${l.quantity} × ${l.title}`),
    total: formatMoney(Number(money.amount), money.currencyCode),
    payment: order.displayFinancialStatus === 'PAID' ? 'paid' : 'not paid yet',
    deliveryTown: order.shippingAddress?.city ?? null,
    placedAt: order.createdAt.slice(0, 10),
    cancelReason: null,
    tracking: t ? { courier: t.company, number: t.number, link: t.url } : null,
    source: 'online store',
  }
  return {
    phone: order.phone ?? order.shippingAddress?.phone ?? order.billingAddress?.phone ?? null,
    email: order.email ?? null,
    view,
    storeOrderId: Number(order.id.split('/').pop()),
  }
}

type Transaction = {
  id: string
  kind: string
  status: string
  gateway: string
  manualPaymentGateway: boolean
}

/**
 * Refunds a store order after the owner approved it: back through the payment it was paid with when Shopify took
 * the payment, else only recorded in Shopify (cash on delivery, bank transfer marked paid: the owner pays it back).
 */
export async function shopifyRefund(
  store: ShopifyStore,
  input: { storeOrderId: number; amount: number; reason: string; key: string },
) {
  const orderId = gid('Order', String(input.storeOrderId))
  const data = await shopifyQuery<{ order: { transactions: Transaction[] } | null }>(
    store,
    `query Payments($id: ID!) { order(id: $id) { transactions { id kind status gateway manualPaymentGateway } } }`,
    { id: orderId },
  )
  if (!data.order) throw new ConnectorProblem('That order isn’t in the store any more.')
  // The payment to refund against: a successful sale or capture. A "manual" one (cash on delivery, bank transfer
  // marked paid) is only recorded; a gateway payment goes back the way the customer paid.
  const paid = data.order.transactions.find(
    (t) => (t.kind === 'SALE' || t.kind === 'CAPTURE') && t.status === 'SUCCESS',
  )
  if (!paid) throw new ConnectorProblem('This order isn’t paid in Shopify, so there’s nothing to refund there.')
  const amount = input.amount.toFixed(2)
  const refunded = await shopifyQuery<{ refundCreate: { refund: { id: string } | null; userErrors: UserError[] } }>(
    store,
    // The key makes a retry of the same approval a no-op instead of a second refund.
    `mutation Refund($input: RefundInput!) { refundCreate(input: $input) @idempotent(key: "${input.key}") {
      refund { id } userErrors { field message } } }`,
    {
      input: {
        orderId,
        note: input.reason.slice(0, 200),
        transactions: [{ orderId, parentId: paid.id, kind: 'REFUND', gateway: paid.gateway, amount }],
      },
    },
  )
  check(refunded.refundCreate.userErrors)
  return { via: paid.manualPaymentGateway ? ('recorded' as const) : ('gateway' as const) }
}
