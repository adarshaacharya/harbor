import { formatMoney, type OrderStatus, type OrderView } from '@omni/shared'
import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm'
import type { Db } from './index.ts'
import { contacts, conversations, messages, orderItems, orders, products, productVariants } from './schema.ts'

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]

/** A rule the order broke (out of stock, wrong status). Safe to show to staff and to the AI. */
export class OrderError extends Error {}

export type PlaceOrderInput = {
  contactId: string
  conversationId: string | null
  createdBy: 'ai' | 'user'
  items: { variantId: string; quantity: number }[]
  customerName?: string
  phone?: string
  address?: string
  paymentMethod?: string
  notes?: string
}

export type Actor = { id: string; name: string }

/** Internal note in the conversation thread. Never sent to the customer. */
async function addNote(tx: Tx, conversationId: string | null, content: string) {
  if (!conversationId) return
  await tx
    .insert(messages)
    .values({ conversationId, direction: 'outbound', senderType: 'system', content, status: 'sent' })
  await tx.update(conversations).set({ lastMessageAt: new Date() }).where(eq(conversations.id, conversationId))
}

const itemName = (product: string, label: string) => (label === 'Default' ? product : `${product} (${label})`)

/**
 * Creates a pending order, or replaces the conversation's pending order if there is one, so a customer
 * changing their mind does not leave duplicates. Prices always come from the catalogue, never the caller.
 */
export async function placeOrder(db: Db, input: PlaceOrderInput) {
  const quantities = new Map<string, number>()
  for (const item of input.items) quantities.set(item.variantId, (quantities.get(item.variantId) ?? 0) + item.quantity)
  if (quantities.size === 0) throw new OrderError('An order needs at least one item')

  const variants = await db
    .select({
      id: productVariants.id,
      label: productVariants.label,
      price: productVariants.price,
      stock: productVariants.stock,
      productName: products.name,
      currency: products.currency,
    })
    .from(productVariants)
    .innerJoin(products, eq(products.id, productVariants.productId))
    .where(and(inArray(productVariants.id, [...quantities.keys()]), eq(products.active, true)))

  if (variants.length !== quantities.size) throw new OrderError('One or more items are not in the catalogue')
  const currency = variants[0]?.currency ?? 'USD'
  if (variants.some((v) => v.currency !== currency))
    throw new OrderError('All items in one order must share a currency')

  const lines = variants.map((v) => {
    const quantity = quantities.get(v.id) ?? 0
    const name = itemName(v.productName, v.label)
    if (v.stock <= 0) throw new OrderError(`${name} is out of stock`)
    if (quantity > v.stock) throw new OrderError(`Only ${v.stock} left of ${name}`)
    return { variantId: v.id, productName: v.productName, variantLabel: v.label, unitPrice: v.price, quantity }
  })
  const total = Math.round(lines.reduce((sum, l) => sum + l.unitPrice * l.quantity, 0) * 100) / 100

  const details = {
    customerName: input.customerName,
    phone: input.phone,
    address: input.address,
    paymentMethod: input.paymentMethod,
    notes: input.notes,
  }

  return db.transaction(async (tx) => {
    const [existing] = input.conversationId
      ? await tx
          .select({ id: orders.id, number: orders.number })
          .from(orders)
          .where(and(eq(orders.conversationId, input.conversationId), eq(orders.status, 'pending')))
          .for('update')
      : []

    let order: { id: string; number: number }
    if (existing) {
      // Fields left out keep their earlier values (the AI often resends only what changed).
      const changes = Object.fromEntries(Object.entries(details).filter(([, v]) => v !== undefined))
      await tx
        .update(orders)
        .set({ ...changes, currency, total })
        .where(eq(orders.id, existing.id))
      await tx.delete(orderItems).where(eq(orderItems.orderId, existing.id))
      order = existing
    } else {
      const [created] = await tx
        .insert(orders)
        .values({
          ...details,
          contactId: input.contactId,
          conversationId: input.conversationId,
          createdBy: input.createdBy,
          currency,
          total,
        })
        .returning({ id: orders.id, number: orders.number })
      if (!created) throw new Error('order insert failed')
      order = created
    }
    await tx.insert(orderItems).values(lines.map((l) => ({ ...l, orderId: order.id })))

    const by = input.createdBy === 'ai' ? 'AI' : 'a teammate'
    await addNote(
      tx,
      input.conversationId,
      `Order #${order.number} ${existing ? 'updated' : 'placed'} by ${by} · ${formatMoney(total, currency)} · awaiting approval`,
    )
    return { ...order, updated: Boolean(existing), currency, total, lines }
  })
}

async function toViews(db: Db, rows: { order: typeof orders.$inferSelect; contact: typeof contacts.$inferSelect }[]) {
  if (rows.length === 0) return []
  const items = await db
    .select()
    .from(orderItems)
    .where(
      inArray(
        orderItems.orderId,
        rows.map((r) => r.order.id),
      ),
    )
  return rows.map(
    ({ order: o, contact }): OrderView => ({
      id: o.id,
      number: o.number,
      status: o.status,
      currency: o.currency,
      total: o.total,
      customerName: o.customerName,
      phone: o.phone,
      address: o.address,
      paymentMethod: o.paymentMethod,
      notes: o.notes,
      createdBy: o.createdBy,
      contact: { id: contact.id, name: contact.name, phone: contact.phone },
      conversationId: o.conversationId,
      lines: items
        .filter((i) => i.orderId === o.id)
        .map((i) => ({
          id: i.id,
          variantId: i.variantId,
          productName: i.productName,
          variantLabel: i.variantLabel,
          unitPrice: i.unitPrice,
          quantity: i.quantity,
        })),
      cancelReason: o.cancelReason,
      createdAt: o.createdAt.toISOString(),
      confirmedAt: o.confirmedAt?.toISOString() ?? null,
      fulfilledAt: o.fulfilledAt?.toISOString() ?? null,
      cancelledAt: o.cancelledAt?.toISOString() ?? null,
    }),
  )
}

export async function listOrders(db: Db, filter: { status?: OrderStatus; contactId?: string; limit?: number } = {}) {
  const rows = await db
    .select({ order: orders, contact: contacts })
    .from(orders)
    .innerJoin(contacts, eq(contacts.id, orders.contactId))
    .where(
      and(
        filter.status ? eq(orders.status, filter.status) : undefined,
        filter.contactId ? eq(orders.contactId, filter.contactId) : undefined,
      ),
    )
    .orderBy(desc(orders.createdAt))
    .limit(filter.limit ?? 200)
  return toViews(db, rows)
}

export async function getOrder(db: Db, id: string) {
  const rows = await db
    .select({ order: orders, contact: contacts })
    .from(orders)
    .innerJoin(contacts, eq(contacts.id, orders.contactId))
    .where(eq(orders.id, id))
  return (await toViews(db, rows))[0]
}

export async function countOrdersByStatus(db: Db) {
  const rows = await db
    .select({ status: orders.status, count: sql<number>`count(*)::int` })
    .from(orders)
    .groupBy(orders.status)
  return Object.fromEntries(rows.map((r) => [r.status, r.count])) as Partial<Record<OrderStatus, number>>
}

/** Locks the order row and checks it is in one of the allowed states. */
async function lockOrder(tx: Tx, id: string, allowed: OrderStatus[], action: string) {
  const [order] = await tx.select().from(orders).where(eq(orders.id, id)).for('update')
  if (!order) return undefined
  if (!allowed.includes(order.status)) {
    throw new OrderError(`Order #${order.number} is ${order.status}, so it cannot be ${action}`)
  }
  return order
}

/** Approves a pending order and takes its items off stock. Fails without changes if anything ran out. */
export async function confirmOrder(db: Db, id: string, actor: Actor) {
  return db.transaction(async (tx) => {
    const order = await lockOrder(tx, id, ['pending'], 'confirmed')
    if (!order) return undefined
    const lines = await tx.select().from(orderItems).where(eq(orderItems.orderId, id))

    for (const line of lines) {
      const name = itemName(line.productName, line.variantLabel)
      if (!line.variantId) throw new OrderError(`${name} is no longer in the catalogue`)
      const [taken] = await tx
        .update(productVariants)
        .set({ stock: sql`${productVariants.stock} - ${line.quantity}` })
        .where(and(eq(productVariants.id, line.variantId), gte(productVariants.stock, line.quantity)))
        .returning({ id: productVariants.id })
      if (!taken) {
        const [variant] = await tx
          .select({ stock: productVariants.stock })
          .from(productVariants)
          .where(eq(productVariants.id, line.variantId))
        throw new OrderError(
          variant ? `Only ${variant.stock} left of ${name}` : `${name} is no longer in the catalogue`,
        )
      }
    }

    await tx
      .update(orders)
      .set({ status: 'confirmed', confirmedAt: new Date(), confirmedByUserId: actor.id })
      .where(eq(orders.id, id))
    await addNote(tx, order.conversationId, `Order #${order.number} confirmed by ${actor.name}`)
    return order.id
  })
}

export async function fulfillOrder(db: Db, id: string, actor: Actor) {
  return db.transaction(async (tx) => {
    const order = await lockOrder(tx, id, ['confirmed'], 'marked fulfilled')
    if (!order) return undefined
    await tx.update(orders).set({ status: 'fulfilled', fulfilledAt: new Date() }).where(eq(orders.id, id))
    await addNote(tx, order.conversationId, `Order #${order.number} marked fulfilled by ${actor.name}`)
    return order.id
  })
}

/** Cancels a pending or confirmed order. Stock taken by a confirmed order goes back to the variants. */
export async function cancelOrder(db: Db, id: string, actor: Actor, reason?: string) {
  return db.transaction(async (tx) => {
    const order = await lockOrder(tx, id, ['pending', 'confirmed'], 'cancelled')
    if (!order) return undefined

    if (order.status === 'confirmed') {
      const lines = await tx.select().from(orderItems).where(eq(orderItems.orderId, id))
      for (const line of lines) {
        if (!line.variantId) continue
        await tx
          .update(productVariants)
          .set({ stock: sql`${productVariants.stock} + ${line.quantity}` })
          .where(eq(productVariants.id, line.variantId))
      }
    }

    await tx
      .update(orders)
      .set({ status: 'cancelled', cancelledAt: new Date(), cancelReason: reason || null })
      .where(eq(orders.id, id))
    await addNote(
      tx,
      order.conversationId,
      `Order #${order.number} cancelled by ${actor.name}${reason ? `: ${reason}` : ''}`,
    )
    return order.id
  })
}
