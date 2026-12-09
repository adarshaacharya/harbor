import type { PurchaseOrderView, SupplierBill } from '@harbor/shared'
import { and, desc, eq, inArray, sql } from 'drizzle-orm'
import { makeChanges } from './changes.ts'
import type { Db } from './index.ts'
import { expenses, products, productVariants, purchaseOrderItems, purchaseOrders, suppliers } from './schema.ts'

export class PurchaseOrderError extends Error {}

/** "Maroon kurta (M)", or the product's name alone when it has one option. */
const lineName = (name: string, label: string) => (label === 'Default' ? name : `${name} (${label})`)

/**
 * A draft order to a supplier, for the owner to approve: the stock agent's (a routine, or asked in chat) or a
 * teammate's. Only the shop's own product options can be on it, each once.
 */
export async function draftPurchaseOrder(
  db: Db,
  input: {
    supplierId: string
    items: { variantId: string; quantity: number }[]
    message: string
    reason?: string | null
    createdBy: 'ai' | 'user'
  },
) {
  const [supplier] = await db.select({ id: suppliers.id }).from(suppliers).where(eq(suppliers.id, input.supplierId))
  if (!supplier) throw new PurchaseOrderError('No such supplier')
  const ids = [...new Set(input.items.map((i) => i.variantId))]
  const found = await db
    .select({ id: productVariants.id })
    .from(productVariants)
    .where(inArray(productVariants.id, ids))
  if (found.length !== ids.length) throw new PurchaseOrderError('Some of those products aren’t in the catalogue')
  return db.transaction(async (tx) => {
    const [order] = await tx
      .insert(purchaseOrders)
      .values({
        supplierId: input.supplierId,
        message: input.message.trim(),
        reason: input.reason?.trim() || null,
        createdBy: input.createdBy,
      })
      .returning({ id: purchaseOrders.id })
    if (!order) throw new Error('purchase order insert failed')
    // The same option twice is one line with both quantities.
    const quantities = new Map<string, number>()
    for (const i of input.items) quantities.set(i.variantId, (quantities.get(i.variantId) ?? 0) + i.quantity)
    await tx
      .insert(purchaseOrderItems)
      .values([...quantities].map(([variantId, quantity]) => ({ purchaseOrderId: order.id, variantId, quantity })))
    return order.id
  })
}

/** Orders to suppliers, newest first, with their lines and what is in stock now. */
export async function listPurchaseOrders(db: Db): Promise<PurchaseOrderView[]> {
  const orders = await db
    .select({
      order: purchaseOrders,
      supplier: {
        id: suppliers.id,
        name: suppliers.name,
        contact: suppliers.contact,
        paymentTerms: suppliers.paymentTerms,
      },
    })
    .from(purchaseOrders)
    .innerJoin(suppliers, eq(suppliers.id, purchaseOrders.supplierId))
    .orderBy(desc(purchaseOrders.createdAt))
    .limit(100)
  if (!orders.length) return []
  const lines = await db
    .select({
      orderId: purchaseOrderItems.purchaseOrderId,
      variantId: purchaseOrderItems.variantId,
      productId: products.id,
      product: products.name,
      label: productVariants.label,
      quantity: purchaseOrderItems.quantity,
      received: purchaseOrderItems.received,
      stock: productVariants.stock,
      costPrice: productVariants.costPrice,
    })
    .from(purchaseOrderItems)
    .innerJoin(productVariants, eq(productVariants.id, purchaseOrderItems.variantId))
    .innerJoin(products, eq(products.id, productVariants.productId))
    .where(
      inArray(
        purchaseOrderItems.purchaseOrderId,
        orders.map((o) => o.order.id),
      ),
    )
  const payments = await db
    .select({ orderId: expenses.purchaseOrderId, paid: sql<number>`sum(${expenses.amount})::float` })
    .from(expenses)
    .where(
      inArray(
        expenses.purchaseOrderId,
        orders.map((o) => o.order.id),
      ),
    )
    .groupBy(expenses.purchaseOrderId)
  const paid = new Map(payments.map((p) => [p.orderId, p.paid]))
  return orders.map(({ order: o, supplier }) => {
    const own = lines.filter((l) => l.orderId === o.id)
    return {
      id: o.id,
      supplier,
      // What arrived once received, else what was ordered; unknown while any option has no cost price.
      cost: own.every((l) => l.costPrice !== null)
        ? Math.round(own.reduce((sum, l) => sum + (l.received ?? l.quantity) * (l.costPrice ?? 0), 0) * 100) / 100
        : null,
      paid: paid.get(o.id) ?? 0,
      status: o.status,
      message: o.message,
      reason: o.reason,
      createdBy: o.createdBy,
      createdAt: o.createdAt.toISOString(),
      orderedAt: o.orderedAt?.toISOString() ?? null,
      receivedAt: o.receivedAt?.toISOString() ?? null,
      lines: own.map((l) => ({
        variantId: l.variantId,
        productId: l.productId,
        name: lineName(l.product, l.label),
        quantity: l.quantity,
        received: l.received,
        stock: l.stock,
      })),
    }
  })
}

/** Received orders to suppliers not fully paid yet, oldest first: what the shop still owes. */
export async function supplierBills(db: Db): Promise<SupplierBill[]> {
  return (await listPurchaseOrders(db))
    .flatMap((o) =>
      o.status === 'received' && o.receivedAt && o.cost !== null && o.paid < o.cost
        ? [
            {
              orderId: o.id,
              supplier: o.supplier.name,
              paymentTerms: o.supplier.paymentTerms,
              receivedAt: o.receivedAt,
              cost: o.cost,
              paid: o.paid,
            },
          ]
        : [],
    )
    .sort((a, b) => a.receivedAt.localeCompare(b.receivedAt))
}

/** Moves an order on from the status it must be in; anything else is refused, so a double click does nothing. */
async function moveOn(
  db: Db,
  id: string,
  from: PurchaseOrderView['status'],
  set: Partial<typeof purchaseOrders.$inferInsert>,
) {
  const [moved] = await db
    .update(purchaseOrders)
    .set(set)
    .where(and(eq(purchaseOrders.id, id), eq(purchaseOrders.status, from)))
    .returning({ id: purchaseOrders.id })
  if (!moved) throw new PurchaseOrderError(`Only an order that is ${from === 'draft' ? 'a draft' : from} can do that`)
}

/** The owner approves a draft: it's placed, and the message is theirs to send. */
export const placePurchaseOrder = (db: Db, id: string) =>
  moveOn(db, id, 'draft', { status: 'ordered', orderedAt: new Date() })

export async function cancelPurchaseOrder(db: Db, id: string) {
  const [order] = await db
    .select({ status: purchaseOrders.status })
    .from(purchaseOrders)
    .where(eq(purchaseOrders.id, id))
  if (order?.status !== 'draft' && order?.status !== 'ordered') {
    throw new PurchaseOrderError('Only a draft or an open order can be cancelled')
  }
  await moveOn(db, id, order.status, { status: 'cancelled' })
}

/**
 * The goods arrived: each line's count (all of it unless told otherwise) is added to stock as one change batch,
 * which the owner can undo like any stock change.
 */
export async function receivePurchaseOrder(
  db: Db,
  id: string,
  by: { userId: string },
  received: Record<string, number> = {},
) {
  return db.transaction(async (tx) => {
    const [moved] = await tx
      .update(purchaseOrders)
      .set({ status: 'received', receivedAt: new Date() })
      .where(and(eq(purchaseOrders.id, id), eq(purchaseOrders.status, 'ordered')))
      .returning({ id: purchaseOrders.id })
    if (!moved) throw new PurchaseOrderError('Only an ordered order can be received')
    const lines = await tx
      .select({
        id: purchaseOrderItems.id,
        variantId: purchaseOrderItems.variantId,
        quantity: purchaseOrderItems.quantity,
        stock: productVariants.stock,
      })
      .from(purchaseOrderItems)
      .innerJoin(productVariants, eq(productVariants.id, purchaseOrderItems.variantId))
      .where(eq(purchaseOrderItems.purchaseOrderId, id))
    const counts = lines.map((l) => ({ ...l, got: Math.max(0, received[l.variantId] ?? l.quantity) }))
    for (const l of counts) {
      await tx.update(purchaseOrderItems).set({ received: l.got }).where(eq(purchaseOrderItems.id, l.id))
    }
    const changes = counts
      .filter((l) => l.got > 0)
      .map((l) => ({ kind: 'variant' as const, id: l.variantId, set: { stock: l.stock + l.got } }))
    return changes.length
      ? makeChanges(tx, changes, { userId: by.userId, via: 'app', stockReason: 'restock', stockRef: 'supplier order' })
      : null
  })
}
