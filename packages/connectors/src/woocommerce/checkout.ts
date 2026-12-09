import { catalogSources, type Db, decryptSecret, eq, inArray, products, productVariants } from '@harbor/db'
import { formatMoney } from '@harbor/shared'
import { ConnectorProblem } from '../errors.ts'
import { type WooStore, wooFetch } from './api.ts'

type WooCoupon = {
  code: string
  amount: string
  discount_type: 'percent' | 'fixed_cart' | 'fixed_product'
  date_expires: string | null
  usage_count: number
  usage_limit: number | null
  minimum_amount: string
  maximum_amount: string
  free_shipping: boolean
  email_restrictions: string[]
  product_ids: number[]
}

async function connectedStore(db: Db) {
  const [source] = await db.select().from(catalogSources).where(eq(catalogSources.enabled, true)).limit(1)
  if (source?.kind !== 'woocommerce' || !source.enabled) return null
  return { source, store: JSON.parse(decryptSecret(source.credentialsEncrypted)) as WooStore }
}

/** Whether the shop has a WooCommerce store connected, for tools that only make sense with one. */
export async function hasWooStore(db: Db) {
  return Boolean(await connectedStore(db))
}

/**
 * A coupon code the customer mentioned, read from the store: whether it works and what it gives. The store
 * checks it again at checkout; this is so the AI never guesses. Run inside the shop.
 */
export async function wooCoupon(db: Db, rawCode: string) {
  const found = await connectedStore(db)
  if (!found) return { found: false as const, note: 'No online store is connected.' }
  const code = rawCode.trim().toLowerCase()
  const { data } = await wooFetch<WooCoupon[]>(found.store, `coupons?code=${encodeURIComponent(code)}`)
  const c = data.find((x) => x.code.toLowerCase() === code)
  if (!c) return { found: false as const, note: `There is no coupon “${rawCode.trim()}”.` }
  const { data: settings } = await wooFetch<{ code: string }>(found.store, 'data/currencies/current')
  const money = (n: string | number) => formatMoney(Number(n), settings.code)
  const expired = c.date_expires ? new Date(c.date_expires).getTime() < Date.now() : false
  const usedUp = c.usage_limit != null && c.usage_count >= c.usage_limit
  const discount =
    c.discount_type === 'percent'
      ? `${Number(c.amount)}% off`
      : c.discount_type === 'fixed_cart'
        ? `${money(c.amount)} off the order`
        : `${money(c.amount)} off each item it covers`
  return {
    found: true as const,
    valid: !expired && !usedUp,
    reason: expired ? 'It has expired.' : usedUp ? 'It has been used up.' : undefined,
    discount,
    minimumSpend: Number(c.minimum_amount) > 0 ? money(c.minimum_amount) : undefined,
    maximumSpend: Number(c.maximum_amount) > 0 ? money(c.maximum_amount) : undefined,
    expires: c.date_expires?.slice(0, 10),
    freeShipping: c.free_shipping || undefined,
    onlySomeProducts: c.product_ids.length > 0 || undefined,
    onlySomeCustomers: c.email_restrictions.length > 0 || undefined,
    note: 'The store applies it at checkout: use store-checkout to give the customer the payment link with it.',
  }
}

type WooOrder = { id: number; number: string; total: string; currency: string; payment_url: string }

/**
 * A pending order in the store for the items the customer chose (with their coupon), and the store's own page
 * to pay it. The store works out the total (coupon, delivery, tax), so the AI quotes what the customer will
 * pay. Items not from the store are left out. Run inside the shop.
 */
export async function wooCheckout(
  db: Db,
  input: {
    items: { variantId: string; quantity: number }[]
    coupon?: string
    customer: { name?: string | null; phone?: string | null; email?: string | null }
    note: string
  },
) {
  const found = await connectedStore(db)
  if (!found) throw new ConnectorProblem('No online store is connected.')
  const rows = await db
    .select({
      id: productVariants.id,
      variant: productVariants.externalId,
      product: products.externalId,
      sourceId: products.sourceId,
      name: products.name,
    })
    .from(productVariants)
    .innerJoin(products, eq(products.id, productVariants.productId))
    .where(
      inArray(
        productVariants.id,
        input.items.map((i) => i.variantId),
      ),
    )
  const lines = input.items.flatMap((i) => {
    const v = rows.find((r) => r.id === i.variantId && r.sourceId === found.source.id)
    if (!v?.product || !v.variant) return []
    return [
      {
        product_id: Number(v.product),
        ...(v.variant !== v.product ? { variation_id: Number(v.variant) } : {}),
        quantity: i.quantity,
      },
    ]
  })
  if (lines.length === 0) throw new ConnectorProblem('None of these items are sold on the online store.')
  const [first, ...rest] = (input.customer.name ?? '').trim().split(/\s+/)
  const { data } = await wooFetch<WooOrder>(found.store, 'orders', {
    method: 'POST',
    body: {
      status: 'pending',
      set_paid: false,
      customer_note: input.note,
      billing: {
        first_name: first ?? '',
        last_name: rest.join(' '),
        phone: input.customer.phone ?? '',
        ...(input.customer.email ? { email: input.customer.email } : {}),
      },
      line_items: lines,
      ...(input.coupon ? { coupon_lines: [{ code: input.coupon.trim().toLowerCase() }] } : {}),
    },
  })
  return {
    url: data.payment_url,
    orderNumber: data.number,
    total: Number(data.total),
    currency: data.currency,
    skipped: input.items.length - lines.length,
  }
}
