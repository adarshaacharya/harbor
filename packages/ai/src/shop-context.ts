import { type Db, eq, getAiSettingsCached, getPermissions, getWorkspace, products, productVariants } from '@omni/db'
import { paymentSummary } from '@omni/payments/service'
import { type BusinessProfile, formatMoney, type Guardrails } from '@omni/shared'
import { findPrices } from './guardrails/prices.ts'

/**
 * What the shop sells and says, read one way for every part of the AI: the sales agent's instructions, the
 * reply guard, the judge behind practice chats and quality checks. Prices come from the catalogue, payment
 * methods from Payments, the delivery charge from the shop's settings, the rest from the owner's shop basics,
 * limits from their guardrails; nothing here is made up or hardcoded, and nothing is typed twice.
 */

/** The owner's business details, in the order and words the AI is shown them. */
export const BUSINESS_FIELDS: [keyof BusinessProfile, string][] = [
  ['category', 'Kind of shop'],
  ['about', 'About'],
  ['hours', 'Opening hours'],
  ['location', 'Location'],
  ['contact', 'Contact'],
  ['delivery', 'Delivery'],
  ['payments', 'Payment'],
  ['returns', 'Returns and exchanges'],
]

export type ShopContext = {
  name: string
  currency: string
  /** Business details the owner filled in. */
  details: { key: keyof BusinessProfile; label: string; value: string }[]
  rules: {
    discountMaxPercent: number
    discountMinOrder: number
    neverPromise: string[]
    /** The discount rule in plain words, e.g. "Up to 10% off. No other discounts." */
    discounts: string
  }
  /** Amounts a reply may quote besides catalogue prices: the delivery fee and any in the business details. */
  fees: number[]
}

/** The discount rule in words the AI and the checks read. */
export const discountRule = (g: Pick<Guardrails, 'discountMaxPercent' | 'discountMinOrder'>) =>
  g.discountMaxPercent > 0
    ? `Customers may bargain: a price the offer-price tool approved (in the tool facts) is approved by the shop. Otherwise up to ${g.discountMaxPercent}% off${g.discountMinOrder > 0 ? `, only on orders of ${g.discountMinOrder} or more` : ''}. No other discounts.`
    : 'Prices are fixed: no discounts or bargaining. Saying the prices are fixed is correct.'

/** The current shop's context (cached settings, so it is cheap to call per reply). */
export async function getShopContext(db: Db): Promise<ShopContext> {
  const [shop, settings, { guardrails: g }] = await Promise.all([
    getWorkspace(db),
    getAiSettingsCached(db),
    getPermissions(db),
  ])
  const payments = await paymentSummary(db, shop.currency)
  const fee = shop.deliveryFee > 0 ? `Usual delivery charge ${formatMoney(shop.deliveryFee, shop.currency)}.` : ''
  // Set up once in Payments and Shop settings; older free-text payment details apply only until Payments is set up.
  const value = (key: keyof BusinessProfile) => {
    const typed = settings.business[key]?.trim() ?? ''
    if (key === 'payments') return payments ?? typed
    if (key === 'delivery') return [typed, fee].filter(Boolean).join(' ')
    return typed
  }
  const details = BUSINESS_FIELDS.flatMap(([key, label]) => {
    const v = value(key)
    return v ? [{ key, label, value: v }] : []
  })
  return {
    name: shop.name,
    currency: shop.currency,
    details,
    rules: {
      discountMaxPercent: g.discountMaxPercent,
      discountMinOrder: g.discountMinOrder,
      neverPromise: g.neverPromise,
      discounts: discountRule(g),
    },
    fees: [
      ...(shop.deliveryFee > 0 ? [shop.deliveryFee] : []),
      ...details.flatMap((d) => findPrices(d.value).map((p) => p.amount)),
    ],
  }
}

/** The business details by field, for checks that take them as data. */
export const detailsByKey = (ctx: ShopContext) => Object.fromEntries(ctx.details.map((d) => [d.key, d.value]))

/** Policies and limits as lines for a prompt: the business details, then the discount and never-promise rules. */
export const policyLines = (ctx: ShopContext) => [
  ...ctx.details.map((d) => `${d.label}: ${d.value}`),
  `Discounts: ${ctx.rules.discounts}`,
  ...(ctx.rules.neverPromise.length ? [`Never promise: ${ctx.rules.neverPromise.join(', ')}`] : []),
]

/** Active products as lines (name, variant, price, stock, a short description), for judges and practice. */
export async function catalogueLines(db: Db, ctx: ShopContext, limit = 60) {
  const rows = await db
    .select({
      name: products.name,
      description: products.description,
      label: productVariants.label,
      price: productVariants.price,
      stock: productVariants.stock,
    })
    .from(productVariants)
    .innerJoin(products, eq(products.id, productVariants.productId))
    .where(eq(products.active, true))
    .limit(limit)
  return rows.map(
    (r) =>
      `${r.name} (${r.label}): ${ctx.currency} ${r.price}, ${r.stock} in stock${r.description ? ` — ${r.description.slice(0, 160)}` : ''}`,
  )
}
