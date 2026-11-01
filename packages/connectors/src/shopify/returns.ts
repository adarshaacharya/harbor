import { ConnectorProblem } from '../errors.ts'
import { type ShopifyStore, shopifyQuery } from './api.ts'

type UserError = { field: string[] | null; message: string }
const gid = (kind: string, id: string) => (id.startsWith('gid://') ? id : `gid://shopify/${kind}/${id}`)
const check = (errors: UserError[] | undefined) => {
  if (errors?.length) throw new ConnectorProblem(`Shopify: ${errors.map((e) => e.message).join('; ')}`)
}

/**
 * What can still be returned from a Shopify order: each shipped line (Shopify's fulfillment line, which a return
 * needs), how many are left to return, and what one cost after discounts. Needs the app's "returns" access.
 */
export async function shopifyReturnableLines(store: ShopifyStore, storeOrderId: string) {
  const orderId = gid('Order', storeOrderId)
  const d = await shopifyQuery<{
    order: { currencyCode: string } | null
    returnableFulfillments: {
      nodes: {
        fulfillment: { createdAt: string }
        returnableFulfillmentLineItems: {
          nodes: {
            quantity: number
            fulfillmentLineItem: {
              id: string
              lineItem: {
                name: string
                variantTitle: string | null
                discountedUnitPriceAfterAllDiscountsSet: { shopMoney: { amount: string } }
              }
            }
          }[]
        }
      }[]
    }
  }>(
    store,
    `query($id: ID!) { order(id: $id) { currencyCode }
      returnableFulfillments(orderId: $id, first: 10) { nodes { fulfillment { createdAt }
        returnableFulfillmentLineItems(first: 50) { nodes { quantity fulfillmentLineItem { id
          lineItem { name variantTitle discountedUnitPriceAfterAllDiscountsSet { shopMoney { amount } } } } } } } } }`,
    { id: orderId },
  )
  if (!d.order) throw new ConnectorProblem('That order isn’t in the store any more.')
  const shipped = d.returnableFulfillments.nodes.map((f) => new Date(f.fulfillment.createdAt).getTime())
  return {
    currency: d.order.currencyCode,
    shippedAt: shipped.length ? new Date(Math.min(...shipped)) : null,
    lines: d.returnableFulfillments.nodes.flatMap((f) =>
      f.returnableFulfillmentLineItems.nodes.map((n) => ({
        storeLineId: n.fulfillmentLineItem.id,
        name: n.fulfillmentLineItem.lineItem.name,
        variant: n.fulfillmentLineItem.lineItem.variantTitle ?? '',
        quantity: n.quantity,
        unitPrice: Number(n.fulfillmentLineItem.lineItem.discountedUnitPriceAfterAllDiscountsSet.shopMoney.amount),
      })),
    ),
  }
}

/** Records an accepted return in Shopify (open, so the shop can receive it), and returns its id. */
export async function shopifyCreateReturn(
  store: ShopifyStore,
  input: { storeOrderId: string; items: { storeLineId: string; quantity: number }[]; reason: string },
) {
  const d = await shopifyQuery<{ returnCreate: { return: { id: string } | null; userErrors: UserError[] } }>(
    store,
    `mutation($input: ReturnInput!) { returnCreate(returnInput: $input) { return { id } userErrors { field message } } }`,
    {
      input: {
        orderId: gid('Order', input.storeOrderId),
        returnLineItems: input.items.map((i) => ({
          fulfillmentLineItemId: i.storeLineId,
          quantity: i.quantity,
          returnReasonNote: input.reason.slice(0, 255),
        })),
      },
    },
  )
  check(d.returnCreate.userErrors)
  if (!d.returnCreate.return) throw new ConnectorProblem('Shopify didn’t make the return.')
  return d.returnCreate.return.id
}

/**
 * The items came back: Shopify confirms them and puts them back in stock. No money moves here; a refund is its own
 * approval.
 */
export async function shopifyReceiveReturn(store: ShopifyStore, returnId: string) {
  type Line = { id: string; processableQuantity: number; fulfillmentLineItem: { id: string } }
  const d = await shopifyQuery<{
    return: {
      returnLineItems: { nodes: Line[] }
      reverseFulfillmentOrders: {
        nodes: { lineItems: { nodes: { id: string; fulfillmentLineItem: { id: string } | null }[] } }[]
      }
    } | null
  }>(
    store,
    `query($id: ID!) { return(id: $id) {
      returnLineItems(first: 50) { nodes { ... on ReturnLineItem { id processableQuantity fulfillmentLineItem { id } } } }
      reverseFulfillmentOrders(first: 5) { nodes { lineItems(first: 50) { nodes { id fulfillmentLineItem { id } } } } } } }`,
    { id: returnId },
  )
  if (!d.return) throw new ConnectorProblem('That return isn’t in Shopify any more.')
  // Restocking is said per reverse-fulfillment line, matched to the return's line by the shipped line.
  const reverse = new Map(
    d.return.reverseFulfillmentOrders.nodes
      .flatMap((o) => o.lineItems.nodes)
      .filter((l) => l.fulfillmentLineItem)
      .map((l) => [l.fulfillmentLineItem?.id, l.id]),
  )
  const lines = d.return.returnLineItems.nodes.filter((l) => l.processableQuantity > 0)
  if (!lines.length) return
  const done = await shopifyQuery<{ returnProcess: { userErrors: UserError[] } }>(
    store,
    `mutation($input: ReturnProcessInput!) { returnProcess(input: $input) { userErrors { field message } } }`,
    {
      input: {
        returnId,
        returnLineItems: lines.map((l) => {
          const rfo = reverse.get(l.fulfillmentLineItem.id)
          return {
            id: l.id,
            quantity: l.processableQuantity,
            ...(rfo
              ? {
                  dispositions: [
                    {
                      reverseFulfillmentOrderLineItemId: rfo,
                      quantity: l.processableQuantity,
                      dispositionType: 'RESTOCKED',
                    },
                  ],
                }
              : {}),
          }
        }),
        notifyCustomer: false,
      },
    },
  )
  check(done.returnProcess.userErrors)
}
