import { formatMoney } from '@harbor/shared'
import { ConnectorProblem } from '../errors.ts'
import { type ShopifyStore, shopifyQuery } from './api.ts'

type Money = { amount: string; currencyCode: string }
type CodeDiscount = {
  __typename: 'DiscountCodeBasic' | 'DiscountCodeBxgy' | 'DiscountCodeFreeShipping' | 'DiscountCodeApp'
  status: 'ACTIVE' | 'EXPIRED' | 'SCHEDULED'
  endsAt: string | null
  usageLimit: number | null
  asyncUsageCount: number
  customerSelection?: { __typename: string }
  customerGets?: {
    value: { __typename: string; percentage?: number; amount?: Money; appliesOnEachItem?: boolean }
    items: { __typename: string }
  }
  minimumRequirement:
    | { __typename: 'DiscountMinimumSubtotal'; greaterThanOrEqualToSubtotal: Money }
    | { __typename: 'DiscountMinimumQuantity'; greaterThanOrEqualToQuantity: string }
    | null
}

const DISCOUNT_FIELDS = `
  __typename
  ... on DiscountCodeBasic { status endsAt usageLimit asyncUsageCount
    customerSelection { __typename }
    customerGets { value { __typename ... on DiscountPercentage { percentage }
      ... on DiscountAmount { amount { amount currencyCode } appliesOnEachItem } } items { __typename } }
    minimumRequirement { __typename
      ... on DiscountMinimumSubtotal { greaterThanOrEqualToSubtotal { amount currencyCode } }
      ... on DiscountMinimumQuantity { greaterThanOrEqualToQuantity } } }
  ... on DiscountCodeFreeShipping { status endsAt usageLimit asyncUsageCount
    minimumRequirement { __typename
      ... on DiscountMinimumSubtotal { greaterThanOrEqualToSubtotal { amount currencyCode } }
      ... on DiscountMinimumQuantity { greaterThanOrEqualToQuantity } } }
  ... on DiscountCodeBxgy { status endsAt usageLimit asyncUsageCount }`

/**
 * A discount code the customer mentioned, read from Shopify: whether it works and what it gives. Shopify checks it
 * again at checkout; this is so the AI never guesses. Same shape as a WooCommerce coupon.
 */
export async function shopifyCoupon(store: ShopifyStore, rawCode: string) {
  const code = rawCode.trim()
  const d = await shopifyQuery<{ codeDiscountNodeByCode: { codeDiscount: CodeDiscount } | null }>(
    store,
    `query($code: String!) { codeDiscountNodeByCode(code: $code) { codeDiscount { ${DISCOUNT_FIELDS} } } }`,
    { code },
  )
  const c = d.codeDiscountNodeByCode?.codeDiscount
  if (!c) return { found: false as const, note: `There is no discount code “${code}”.` }
  const money = (m: Money) => formatMoney(Number(m.amount), m.currencyCode)
  const usedUp = c.usageLimit != null && c.asyncUsageCount >= c.usageLimit
  const value = c.customerGets?.value
  const discount =
    c.__typename === 'DiscountCodeFreeShipping'
      ? 'free delivery'
      : c.__typename === 'DiscountCodeBxgy'
        ? 'a buy-X-get-Y offer'
        : value?.percentage != null
          ? `${Math.round(value.percentage * 100)}% off`
          : value?.amount
            ? `${money(value.amount)} off${value.appliesOnEachItem ? ' each item it covers' : ' the order'}`
            : 'a discount'
  const min = c.minimumRequirement
  return {
    found: true as const,
    valid: c.status === 'ACTIVE' && !usedUp,
    reason:
      c.status === 'EXPIRED'
        ? 'It has expired.'
        : c.status === 'SCHEDULED'
          ? 'It hasn’t started yet.'
          : usedUp
            ? 'It has been used up.'
            : undefined,
    discount,
    minimumSpend:
      min?.__typename === 'DiscountMinimumSubtotal'
        ? money(min.greaterThanOrEqualToSubtotal)
        : min?.__typename === 'DiscountMinimumQuantity'
          ? `${min.greaterThanOrEqualToQuantity} ${Number(min.greaterThanOrEqualToQuantity) === 1 ? 'item' : 'items'}`
          : undefined,
    expires: c.endsAt?.slice(0, 10),
    freeShipping: c.__typename === 'DiscountCodeFreeShipping' || undefined,
    onlySomeProducts: (c.customerGets && c.customerGets.items.__typename !== 'AllDiscountItems') || undefined,
    onlySomeCustomers: (c.customerSelection && c.customerSelection.__typename !== 'DiscountCustomerAll') || undefined,
    note: 'The store applies it at checkout: use store-checkout to give the customer the payment link with it.',
  }
}

/**
 * A draft order in Shopify for the items the customer chose (with their discount code), and Shopify's own checkout
 * page to pay it. Shopify works out the total (discount, tax); delivery is chosen at checkout.
 */
export async function shopifyCheckout(
  store: ShopifyStore,
  input: {
    lines: { variantId: string; quantity: number }[]
    coupon?: string
    customer: { phone?: string | null; email?: string | null }
    note: string
  },
) {
  const d = await shopifyQuery<{
    draftOrderCreate: {
      draftOrder: { name: string; invoiceUrl: string; totalPriceSet: { shopMoney: Money } } | null
      userErrors: { message: string }[]
    }
  }>(
    store,
    `mutation($input: DraftOrderInput!) { draftOrderCreate(input: $input) {
      draftOrder { name invoiceUrl totalPriceSet { shopMoney { amount currencyCode } } } userErrors { message } } }`,
    {
      input: {
        lineItems: input.lines,
        note: input.note,
        tags: ['chat-order'],
        ...(input.coupon ? { discountCodes: [input.coupon.trim()] } : {}),
        ...(input.customer.email ? { email: input.customer.email } : {}),
        ...(input.customer.phone ? { phone: input.customer.phone } : {}),
      },
    },
  )
  if (d.draftOrderCreate.userErrors.length) {
    throw new ConnectorProblem(`Shopify: ${d.draftOrderCreate.userErrors.map((e) => e.message).join('; ')}`)
  }
  const draft = d.draftOrderCreate.draftOrder
  if (!draft) throw new ConnectorProblem('Shopify didn’t make the checkout.')
  return {
    url: draft.invoiceUrl,
    orderNumber: draft.name,
    total: Number(draft.totalPriceSet.shopMoney.amount),
    currency: draft.totalPriceSet.shopMoney.currencyCode,
  }
}
