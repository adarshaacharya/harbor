import { catalogSources, type Db, eq, inArray, orderItems, orders, products, productVariants } from '@harbor/db'
import { type CatalogPushJob, productKey, sheetColumns, variantKey } from '@harbor/shared'
import { logCatalogEvent } from '../activity.ts'
import { ConnectorProblem } from '../errors.ts'
import { pushShopifyOrder } from '../shopify/orders.ts'
import { pushWooOrder } from '../woocommerce/orders.ts'
import { addTab, appendRows, columnLetter, getSpreadsheet, readTab, writeCells } from './api.ts'
import { googleAccessToken } from './auth.ts'

export const ORDERS_TAB = 'Orders'
export const ORDER_COLUMNS = [
  'Order',
  'Date',
  'Status',
  'Payment',
  'Customer',
  'Phone',
  'Address',
  'Items',
  'Total',
  'Currency',
] as const

const toNumber = (raw: string) => {
  const n = Number(String(raw).replace(/[^\d.-]/g, ''))
  return Number.isFinite(n) ? n : 0
}

/**
 * The stock cells to write for some stock changes, found by product name and SKU or size, the way the sync matches
 * rows. Each change is added to what the sheet says now, so an edit someone just made in the sheet is kept.
 */
export function stockUpdates(table: string[][], changes: { product: string; variant: string; delta: number }[]) {
  const [header = [], ...rows] = table
  const col = sheetColumns(header)
  if (col.name === undefined || col.stock === undefined) return { cells: [], missing: changes.map((c) => c.product) }
  const at = (r: string[], i: number | undefined) => (i === undefined ? '' : String(r[i] ?? '').trim())
  const cells: { cells: string; values: number[][] }[] = []
  const missing: string[] = []
  for (const change of changes) {
    const index = rows.findIndex(
      (r) =>
        productKey(at(r, col.name)) === change.product &&
        variantKey({ sku: at(r, col.sku) || null, label: at(r, col.variant) || 'Default' }) === change.variant,
    )
    const row = rows[index]
    if (!row) {
      missing.push(change.product)
      continue
    }
    const now = toNumber(at(row, col.stock))
    // Row numbers in A1 count from 1 and the header is row 1.
    cells.push({ cells: `${columnLetter(col.stock)}${index + 2}`, values: [[Math.max(0, now + change.delta)]] })
  }
  return { cells, missing }
}

type OrderRow = typeof orders.$inferSelect
type ItemRow = Pick<typeof orderItems.$inferSelect, 'productName' | 'variantLabel' | 'quantity'>

const STATUS: Record<OrderRow['status'], string> = {
  pending: 'Pending',
  confirmed: 'Confirmed',
  fulfilled: 'Shipped',
  cancelled: 'Cancelled',
}
const PAYMENT: Record<OrderRow['paymentStatus'], string> = { unpaid: 'Unpaid', partial: 'Part paid', paid: 'Paid' }

/** One order as a row of the Orders tab, in ORDER_COLUMNS order. */
export function orderRow(order: OrderRow, items: ItemRow[]) {
  return [
    `#${order.number}`,
    order.createdAt.toISOString().slice(0, 10),
    STATUS[order.status],
    PAYMENT[order.paymentStatus] + (order.paymentMethod ? ` (${order.paymentMethod})` : ''),
    order.customerName ?? '',
    order.phone ?? '',
    [order.address, order.city].filter(Boolean).join(', '),
    items
      .map(
        (i) =>
          `${i.quantity} × ${i.productName}${i.variantLabel && i.variantLabel !== 'Default' ? ` (${i.variantLabel})` : ''}`,
      )
      .join('; '),
    order.total,
    order.currency,
  ]
}

/**
 * Brings the sheet up to date with one order change: takes a confirmed order's items off the sheet's stock (puts
 * them back when a confirmed order is cancelled), and adds or updates the order's row in the Orders tab. Run inside
 * the shop. Throws so the job is retried; a ConnectorProblem is also shown on the sheet's page.
 */
export async function pushOrder(db: Db, job: CatalogPushJob) {
  const [source] = await db.select().from(catalogSources).where(eq(catalogSources.enabled, true)).limit(1)
  if (source?.kind === 'woocommerce' && source.externalId && source.enabled) return pushWooOrder(db, source, job)
  if (source?.kind === 'shopify' && source.enabled) return pushShopifyOrder(db, source, job)
  if (source?.kind !== 'google_sheets' || !source.externalId || !source.enabled) return
  const [order] = await db.select().from(orders).where(eq(orders.id, job.orderId))
  if (!order) return
  const items = await db.select().from(orderItems).where(eq(orderItems.orderId, order.id))
  try {
    const token = await googleAccessToken(source)
    const sheet = await getSpreadsheet(token, source.externalId)
    const tab = source.tab && sheet.tabs.includes(source.tab) ? source.tab : sheet.tabs[0]
    const sign = job.event === 'order.confirmed' ? -1 : job.event === 'order.cancelled' && order.confirmedAt ? 1 : 0
    if (sign && tab) {
      const ids = items.map((i) => i.variantId).filter((id): id is string => Boolean(id))
      const synced = ids.length
        ? await db
            .select({ id: productVariants.id, variant: productVariants.externalId, product: products.externalId })
            .from(productVariants)
            .innerJoin(products, eq(products.id, productVariants.productId))
            .where(inArray(productVariants.id, ids))
        : []
      const changes = items.flatMap((i) => {
        const v = synced.find((s) => s.id === i.variantId)
        return v?.product && v.variant ? [{ product: v.product, variant: v.variant, delta: sign * i.quantity }] : []
      })
      if (changes.length) {
        const { cells } = stockUpdates(await readTab(token, source.externalId, tab), changes)
        await writeCells(token, source.externalId, tab, cells)
        await logCatalogEvent(db, {
          sourceId: source.id,
          kind: 'order',
          orderId: order.id,
          title: `Order #${order.number}: stock ${sign < 0 ? 'taken off' : 'put back'} in the sheet`,
          detail: items.map((i) => `${i.quantity}× ${i.productName}`).join(', '),
        })
      }
    }
    if (source.writeOrders) {
      if (!sheet.tabs.includes(ORDERS_TAB)) {
        await addTab(token, source.externalId, ORDERS_TAB)
        await appendRows(token, source.externalId, ORDERS_TAB, [[...ORDER_COLUMNS]])
      }
      const existing = await readTab(token, source.externalId, ORDERS_TAB)
      const at = existing.findIndex((r) => String(r[0] ?? '').trim() === `#${order.number}`)
      const row = orderRow(order, items)
      if (at > 0) {
        const last = columnLetter(ORDER_COLUMNS.length - 1)
        await writeCells(token, source.externalId, ORDERS_TAB, [
          { cells: `A${at + 1}:${last}${at + 1}`, values: [row] },
        ])
      } else {
        await appendRows(token, source.externalId, ORDERS_TAB, [row])
      }
      await logCatalogEvent(db, {
        sourceId: source.id,
        kind: 'order',
        orderId: order.id,
        title: `Order #${order.number} ${at > 0 ? 'updated' : 'added'} in the Orders tab`,
        detail: order.status,
      })
    }
  } catch (err) {
    if (err instanceof ConnectorProblem) {
      await logCatalogEvent(db, {
        sourceId: source.id,
        kind: 'order',
        level: 'error',
        orderId: order.id,
        title: `Order #${order.number} didn’t reach the sheet`,
        detail: `${err.message} It will try again.`,
      })
      await db
        .update(catalogSources)
        .set({ lastError: `Order #${order.number} didn’t reach the sheet: ${err.message}` })
        .where(eq(catalogSources.id, source.id))
    }
    throw err
  }
}
