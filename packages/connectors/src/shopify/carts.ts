import { formatMoney } from '@harbor/shared'
import { type ShopifyStore, shopifyQuery } from './api.ts'

/** A checkout someone started on the store and left without paying. */
export type LeftCart = {
  id: string
  /** Shopify's link back to the saved checkout. */
  url: string
  updatedAt: string
  name: string | null
  phones: string[]
  email: string | null
  total: string
  items: string[]
}

type Money = { amount: string; currencyCode: string }
type Node = {
  id: string
  abandonedCheckoutUrl: string
  updatedAt: string
  completedAt: string | null
  customer: {
    firstName: string | null
    defaultEmailAddress: { emailAddress: string } | null
    defaultPhoneNumber: { phoneNumber: string } | null
  } | null
  shippingAddress: { firstName: string | null; phone: string | null } | null
  billingAddress: { phone: string | null } | null
  totalPriceSet: { shopMoney: Money }
  lineItems: { nodes: { title: string | null; variantTitle: string | null; quantity: number }[] }
}

/**
 * Checkouts still open (not paid) that changed between `from` and `to`, newest first, up to 50: Shopify's own
 * abandoned-checkouts list (needs the read_orders scope).
 */
export async function shopifyLeftCarts(store: ShopifyStore, from: Date, to: Date): Promise<LeftCart[]> {
  const d = await shopifyQuery<{ abandonedCheckouts: { nodes: Node[] } }>(
    store,
    `query($q: String!) { abandonedCheckouts(first: 50, reverse: true, query: $q) { nodes {
      id abandonedCheckoutUrl updatedAt completedAt
      customer { firstName defaultEmailAddress { emailAddress } defaultPhoneNumber { phoneNumber } }
      shippingAddress { firstName phone } billingAddress { phone }
      totalPriceSet { shopMoney { amount currencyCode } }
      lineItems(first: 5) { nodes { title variantTitle quantity } } } } }`,
    { q: `status:open updated_at:>'${from.toISOString()}' updated_at:<'${to.toISOString()}'` },
  )
  return d.abandonedCheckouts.nodes
    .filter((n) => !n.completedAt)
    .map((n) => ({
      id: n.id,
      url: n.abandonedCheckoutUrl,
      updatedAt: n.updatedAt,
      name: n.customer?.firstName ?? n.shippingAddress?.firstName ?? null,
      phones: [n.customer?.defaultPhoneNumber?.phoneNumber, n.shippingAddress?.phone, n.billingAddress?.phone].filter(
        (p): p is string => Boolean(p),
      ),
      email: n.customer?.defaultEmailAddress?.emailAddress ?? null,
      total: formatMoney(Number(n.totalPriceSet.shopMoney.amount), n.totalPriceSet.shopMoney.currencyCode),
      items: n.lineItems.nodes.map(
        (i) =>
          `${i.title ?? 'Item'}${i.variantTitle && i.variantTitle !== 'Default Title' ? ` (${i.variantTitle})` : ''}${i.quantity > 1 ? ` ×${i.quantity}` : ''}`,
      ),
    }))
}
