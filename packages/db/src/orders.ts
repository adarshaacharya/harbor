import {
  formatMoney,
  type OrderEvent,
  type OrderStatus,
  type OrdersSummary,
  type OrderView,
  standardPhone,
  type TablePage,
  type TableQuery,
} from '@omni/shared'
import { and, asc, desc, eq, gte, inArray, or, sql } from 'drizzle-orm'
import { users } from './auth-schema.ts'
import { openOffers } from './bargain.ts'
import type { Db } from './index.ts'
import { addShopEvent } from './routines.ts'
import {
  contacts,
  conversations,
  inboxes,
  messages,
  orderEvents,
  orderItems,
  orders,
  products,
  productVariants,
  workspaceSettings,
} from './schema.ts'
import { type FilterFields, likePattern, tableOffset, tableOrderBy, tableWhere } from './table-query.ts'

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
  city?: string
  paymentMethod?: string
  /** True when they pay as it arrives (cash on delivery), false when they pay first. */
  paysOnDelivery?: boolean
  notes?: string
  /** The delivery fee the AI picked from the shop's delivery rules, and which rule; checked by the caller. */
  delivery?: { fee: number; rule: string }
  /** Staff placing an order for a customer. */
  actorUserId?: string
  /**
   * The AI updates the chat's pending order in place. Staff creating a new order get an error instead,
   * so they never overwrite an order the AI took without noticing.
   */
  replacePending?: boolean
}

export type Actor = { id: string; name: string }
/**
 * Who moved an order on: a teammate, or the Sales agent under the shop's permissions. Money (marking paid) stays a
 * teammate's, so it takes an Actor.
 */
export type OrderActor = Actor | { ai: true; name: string }
const actorOf = (actor: OrderActor) =>
  'ai' in actor
    ? { actorType: 'ai' as const, actorUserId: null }
    : { actorType: 'user' as const, actorUserId: actor.id }

/** Internal note in the conversation thread. Never sent to the customer. */
async function addNote(tx: Tx, conversationId: string | null, content: string) {
  if (!conversationId) return
  await tx
    .insert(messages)
    .values({ conversationId, direction: 'outbound', senderType: 'system', content, status: 'sent' })
  await tx.update(conversations).set({ lastMessageAt: new Date() }).where(eq(conversations.id, conversationId))
}

const itemName = (product: string, label: string) => (label === 'Default' ? product : `${product} (${label})`)

const money = (amount: number) => Math.round(amount * 100) / 100

/** Order history kinds that are also shop events routines can start on. */
const SHOP_EVENTS = {
  placed: 'order.placed',
  confirmed: 'order.confirmed',
  paid: 'order.paid',
  cancelled: 'order.cancelled',
  fulfilled: 'order.fulfilled',
} as const

async function addEvent(tx: Tx, event: typeof orderEvents.$inferInsert) {
  await tx.insert(orderEvents).values(event)
  const type = SHOP_EVENTS[event.kind as keyof typeof SHOP_EVENTS]
  if (!type) return
  // The shop comes from the order: online payments are confirmed outside any shop.
  const [order] = await tx
    .select({ shopId: orders.shopId, number: orders.number, total: orders.total, currency: orders.currency })
    .from(orders)
    .where(eq(orders.id, event.orderId))
  if (!order) return
  await addShopEvent(tx, {
    type,
    shopId: order.shopId,
    subjectId: event.orderId,
    summary: `Order #${order.number} (${formatMoney(order.total, order.currency)}) ${event.kind}${event.detail ? `: ${event.detail}` : ''}`,
  })
}

/** The customer's latest message, kept with an AI order as their confirmation in their own words. */
async function lastCustomerMessage(tx: Tx, conversationId: string | null) {
  if (!conversationId) return null
  const [row] = await tx
    .select({ content: messages.content })
    .from(messages)
    .where(and(eq(messages.conversationId, conversationId), eq(messages.senderType, 'contact')))
    .orderBy(desc(messages.createdAt))
    .limit(1)
  return row?.content.slice(0, 500) || null
}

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

  // A price agreed while bargaining in this chat (still open) replaces the catalogue price, never raises it.
  const offers = input.conversationId ? await openOffers(db, input.conversationId) : new Map()
  const lines = variants.map((v) => {
    const quantity = quantities.get(v.id) ?? 0
    const name = itemName(v.productName, v.label)
    if (v.stock <= 0) throw new OrderError(`${name} is out of stock`)
    if (quantity > v.stock) throw new OrderError(`Only ${v.stock} left of ${name}`)
    const agreed = offers.get(v.id)?.price
    const unitPrice = agreed != null && agreed < v.price ? agreed : v.price
    return { variantId: v.id, productName: v.productName, variantLabel: v.label, unitPrice, quantity }
  })
  const subtotal = money(lines.reduce((sum, l) => sum + l.unitPrice * l.quantity, 0))
  const units = lines.reduce((n, l) => n + l.quantity, 0)

  // Saved in the standard form (+9779841234567), so it matches the customer's WhatsApp number and couriers read it.
  const [shop] = await db.select({ country: workspaceSettings.country }).from(workspaceSettings)
  const details = {
    customerName: input.customerName,
    phone: input.phone ? (standardPhone(input.phone, shop?.country) ?? input.phone) : input.phone,
    address: input.address,
    city: input.city,
    paymentMethod: input.paymentMethod,
    paysOnDelivery: input.paysOnDelivery,
    notes: input.notes,
  }

  return db.transaction(async (tx) => {
    const [existing] = input.conversationId
      ? await tx
          .select({ id: orders.id, number: orders.number, deliveryFee: orders.deliveryFee })
          .from(orders)
          .where(and(eq(orders.conversationId, input.conversationId), eq(orders.status, 'pending')))
          .for('update')
      : []

    if (existing && input.replacePending === false) {
      throw new OrderError(`This chat already has order #${existing.number} waiting for approval`)
    }
    let order: { id: string; number: number }
    let total = subtotal
    if (existing) {
      // Fields left out keep their earlier values (the AI often resends only what changed).
      const changes = Object.fromEntries(Object.entries(details).filter(([, v]) => v !== undefined))
      const fee = input.delivery ? input.delivery.fee : existing.deliveryFee
      total = money(subtotal + fee)
      await tx
        .update(orders)
        .set({
          ...changes,
          currency,
          subtotal,
          total,
          ...(input.delivery ? { deliveryFee: fee, deliveryFeeRule: input.delivery.rule } : {}),
        })
        .where(eq(orders.id, existing.id))
      await tx.delete(orderItems).where(eq(orderItems.orderId, existing.id))
      order = existing
    } else {
      if (input.delivery) total = money(subtotal + input.delivery.fee)
      // Each shop counts its own order numbers; the row lock on its settings keeps them unique.
      const [counter] = await tx
        .insert(workspaceSettings)
        .values({ nextOrderNumber: 1002 })
        .onConflictDoUpdate({
          target: workspaceSettings.shopId,
          set: { nextOrderNumber: sql`${workspaceSettings.nextOrderNumber} + 1` },
        })
        .returning({ number: sql<number>`${workspaceSettings.nextOrderNumber} - 1` })
      if (!counter) throw new Error('order number failed')
      const [created] = await tx
        .insert(orders)
        .values({
          number: counter.number,
          ...details,
          contactId: input.contactId,
          conversationId: input.conversationId,
          createdBy: input.createdBy,
          currency,
          subtotal,
          total,
          ...(input.delivery ? { deliveryFee: input.delivery.fee, deliveryFeeRule: input.delivery.rule } : {}),
        })
        .returning({ id: orders.id, number: orders.number })
      if (!created) throw new Error('order insert failed')
      order = created
    }
    await tx.insert(orderItems).values(lines.map((l) => ({ ...l, orderId: order.id })))
    await addEvent(tx, {
      orderId: order.id,
      kind: existing ? 'updated' : 'placed',
      actorType: input.createdBy,
      actorUserId: input.actorUserId,
      detail: `${units} ${units === 1 ? 'item' : 'items'} · ${formatMoney(total, currency)}`,
      quote: input.createdBy === 'ai' ? await lastCustomerMessage(tx, input.conversationId) : null,
    })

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
  const ids = rows.map((r) => r.order.id)
  const [items, events, channels] = await Promise.all([
    db
      .select({
        item: orderItems,
        productId: productVariants.productId,
        stock: productVariants.stock,
        images: products.images,
      })
      .from(orderItems)
      .leftJoin(productVariants, eq(productVariants.id, orderItems.variantId))
      .leftJoin(products, eq(products.id, productVariants.productId))
      .where(inArray(orderItems.orderId, ids)),
    db
      .select({ event: orderEvents, actorName: users.name })
      .from(orderEvents)
      .leftJoin(users, eq(users.id, orderEvents.actorUserId))
      .where(inArray(orderEvents.orderId, ids))
      .orderBy(asc(orderEvents.createdAt)),
    db
      .select({ conversationId: conversations.id, channel: inboxes.channel })
      .from(conversations)
      .innerJoin(inboxes, eq(inboxes.id, conversations.inboxId))
      .where(
        inArray(
          conversations.id,
          rows.flatMap((r) => (r.order.conversationId ? [r.order.conversationId] : [])),
        ),
      ),
  ])
  return rows.map(
    ({ order: o, contact }): OrderView => ({
      id: o.id,
      number: o.number,
      status: o.status,
      currency: o.currency,
      subtotal: o.subtotal,
      deliveryFee: o.deliveryFee,
      deliveryFeeRule: o.deliveryFeeRule,
      total: o.total,
      customerName: o.customerName,
      phone: o.phone,
      address: o.address,
      city: o.city,
      paymentMethod: o.paymentMethod,
      paysOnDelivery: o.paysOnDelivery,
      paymentStatus: o.paymentStatus,
      amountPaid: o.amountPaid,
      paidAt: o.paidAt?.toISOString() ?? null,
      notes: o.notes,
      createdBy: o.createdBy,
      contact: { id: contact.id, name: contact.name, phone: contact.phone },
      conversationId: o.conversationId,
      channel: channels.find((c) => c.conversationId === o.conversationId)?.channel ?? null,
      lines: items
        .filter(({ item }) => item.orderId === o.id)
        .map(({ item: i, productId, stock, images }) => ({
          id: i.id,
          variantId: i.variantId,
          productId,
          productName: i.productName,
          variantLabel: i.variantLabel,
          unitPrice: i.unitPrice,
          quantity: i.quantity,
          image: images?.[0] ?? null,
          stock,
        })),
      history: events
        .filter(({ event }) => event.orderId === o.id)
        .map(
          ({ event: e, actorName }): OrderEvent => ({
            id: e.id,
            kind: e.kind,
            actorType: e.actorType,
            actorName,
            detail: e.detail,
            quote: e.quote,
            createdAt: e.createdAt.toISOString(),
          }),
        ),
      cancelReason: o.cancelReason,
      createdAt: o.createdAt.toISOString(),
      confirmedAt: o.confirmedAt?.toISOString() ?? null,
      fulfilledAt: o.fulfilledAt?.toISOString() ?? null,
      courier: o.courier,
      trackingNumber: o.trackingNumber,
      trackingUrl: o.trackingUrl,
      cancelledAt: o.cancelledAt?.toISOString() ?? null,
    }),
  )
}

export async function listOrders(
  db: Db,
  filter: { status?: OrderStatus; contactId?: string; ids?: string[]; number?: number; limit?: number } = {},
) {
  if (filter.ids?.length === 0) return []
  const rows = await db
    .select({ order: orders, contact: contacts })
    .from(orders)
    .innerJoin(contacts, eq(contacts.id, orders.contactId))
    .where(
      and(
        filter.status ? eq(orders.status, filter.status) : undefined,
        filter.contactId ? eq(orders.contactId, filter.contactId) : undefined,
        filter.ids ? inArray(orders.id, filter.ids) : undefined,
        filter.number ? eq(orders.number, filter.number) : undefined,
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

const orderCustomer = sql`coalesce(nullif(${orders.customerName}, ''), ${contacts.name})`

/** What the Orders table can filter on, by column id. */
const ORDER_FIELDS: FilterFields = {
  number: { variant: 'number', sql: orders.number },
  customer: { variant: 'text', sql: orderCustomer },
  deliverTo: { variant: 'text', sql: sql`concat_ws(', ', ${orders.address}, ${orders.city})` },
  payment: { variant: 'select', sql: orders.paymentStatus },
  total: { variant: 'number', sql: orders.total },
  status: { variant: 'select', sql: orders.status },
  placed: { variant: 'date', sql: orders.createdAt },
  placedBy: { variant: 'select', sql: orders.createdBy },
}
const ORDER_SORT = {
  number: orders.number,
  customer: sql`lower(${orderCustomer})`,
  deliverTo: sql`lower(coalesce(${orders.city}, ${orders.address}))`,
  payment: orders.paymentStatus,
  total: orders.total,
  status: orders.status,
  placed: orders.createdAt,
}

/**
 * One page of orders for the Orders table: search (order #, customer, phone, item), column filters and sort, run
 * in the database, with the total count and money per currency over every matching order (cancelled left out).
 */
export async function queryOrders(
  db: Db,
  q: TableQuery,
  scope: { status?: OrderStatus } = {},
): Promise<TablePage<OrderView, Record<string, number>>> {
  const term = q.search?.trim() ?? ''
  const digits = term.replace(/\D/g, '')
  const search = term
    ? or(
        sql`${orders.number}::text = ${term.replace(/^#/, '')}`,
        sql`${orderCustomer} ilike ${likePattern(term)}`,
        digits.length > 2
          ? sql`regexp_replace(coalesce(${orders.phone}, ${contacts.phone}, ''), '\\D', '', 'g') like ${`%${digits}%`}`
          : undefined,
        sql`exists (select 1 from ${orderItems} i where i.order_id = ${orders.id}
          and (i.product_name ilike ${likePattern(term)} or i.variant_label ilike ${likePattern(term)}))`,
      )
    : undefined
  const where = and(
    scope.status ? eq(orders.status, scope.status) : undefined,
    search,
    tableWhere(ORDER_FIELDS, q.filters),
  )
  const [rows, counted, totals] = await Promise.all([
    db
      .select({ order: orders, contact: contacts })
      .from(orders)
      .innerJoin(contacts, eq(contacts.id, orders.contactId))
      .where(where)
      .orderBy(...tableOrderBy(ORDER_SORT, q.sort, [desc(orders.createdAt), desc(orders.id)]))
      .limit(q.perPage)
      .offset(tableOffset(q)),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(orders)
      .innerJoin(contacts, eq(contacts.id, orders.contactId))
      .where(where),
    db
      .select({
        currency: orders.currency,
        total: sql<number>`coalesce(sum(${orders.total}) filter (where ${orders.status} <> 'cancelled'), 0)::float`,
      })
      .from(orders)
      .innerJoin(contacts, eq(contacts.id, orders.contactId))
      .where(where)
      .groupBy(orders.currency),
  ])
  return {
    rows: await toViews(db, rows),
    rowCount: counted[0]?.count ?? 0,
    totals: Object.fromEntries(totals.map((t) => [t.currency, t.total])),
  }
}

/** The Orders page's headline numbers over every order, in the shop's currency. */
export async function ordersSummary(db: Db): Promise<OrdersSummary> {
  const [settings] = await db.select({ currency: workspaceSettings.currency }).from(workspaceSettings)
  const currency = settings?.currency ?? 'USD'
  const week = sql`${orders.createdAt} > now() - interval '7 days'`
  const sold = sql`${week} and ${orders.status} in ('confirmed', 'fulfilled')`
  const inCurrency = sql`${orders.currency} = ${currency}`
  const [[totals], daily, byStatus] = await Promise.all([
    db
      .select({
        pendingCount: sql<number>`count(*) filter (where ${orders.status} = 'pending')::int`,
        pendingTotal: sql<number>`coalesce(sum(${orders.total}) filter (where ${orders.status} = 'pending' and ${inCurrency}), 0)::float`,
        pendingOldest: sql<string | null>`min(${orders.createdAt}) filter (where ${orders.status} = 'pending')`,
        shipCount: sql<number>`count(*) filter (where ${orders.status} = 'confirmed')::int`,
        shipTotal: sql<number>`coalesce(sum(${orders.total}) filter (where ${orders.status} = 'confirmed' and ${inCurrency}), 0)::float`,
        weekCount: sql<number>`count(*) filter (where ${week} and ${orders.status} <> 'cancelled')::int`,
        weekAi: sql<number>`count(*) filter (where ${week} and ${orders.status} <> 'cancelled' and ${orders.createdBy} = 'ai')::int`,
        soldCount: sql<number>`count(*) filter (where ${sold})::int`,
        soldTotal: sql<number>`coalesce(sum(${orders.total}) filter (where ${sold} and ${inCurrency}), 0)::float`,
      })
      .from(orders),
    db
      .select({
        daysAgo: sql<number>`least(6, floor(extract(epoch from now() - ${orders.createdAt}) / 86400))::int`,
        total: sql<number>`sum(${orders.total})::float`,
      })
      .from(orders)
      .where(and(sold, inCurrency))
      .groupBy(sql`1`),
    countOrdersByStatus(db),
  ])
  const days = Array.from({ length: 7 }, () => 0)
  for (const d of daily) days[6 - d.daysAgo] = (days[6 - d.daysAgo] ?? 0) + d.total
  return {
    currency,
    pending: {
      count: totals?.pendingCount ?? 0,
      total: totals?.pendingTotal ?? 0,
      oldestAt: totals?.pendingOldest ? new Date(totals.pendingOldest).toISOString() : null,
    },
    toShip: { count: totals?.shipCount ?? 0, total: totals?.shipTotal ?? 0 },
    week: {
      count: totals?.weekCount ?? 0,
      byAi: totals?.weekAi ?? 0,
      sold: totals?.soldCount ?? 0,
      soldTotal: totals?.soldTotal ?? 0,
      daily: days,
    },
    byStatus,
  }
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

/** Records that the customer got a sent order (they said so, or the courier did). Not money: no approval. */
export async function markDelivered(db: Db, id: string, actor: OrderActor, quote?: string) {
  return db.transaction(async (tx) => {
    const order = await lockOrder(tx, id, ['confirmed', 'fulfilled'], 'marked delivered')
    if (!order) return undefined
    if (order.deliveredAt) return order.id
    const now = new Date()
    await tx
      .update(orders)
      // Got it before anyone marked it sent: it was sent.
      .set({ status: 'fulfilled', deliveredAt: now, ...(order.fulfilledAt ? {} : { fulfilledAt: now }) })
      .where(eq(orders.id, id))
    await addEvent(tx, { orderId: id, kind: 'delivered', ...actorOf(actor), quote: quote?.slice(0, 500) || null })
    await addNote(tx, order.conversationId, `Order #${order.number} delivered (${actor.name})`)
    return order.id
  })
}

/** Approves a pending order and takes its items off stock. Fails without changes if anything ran out. */
export async function confirmOrder(db: Db, id: string, actor: OrderActor, options: { deliveryFee?: number } = {}) {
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

    const deliveryFee = options.deliveryFee ?? order.deliveryFee
    const total = money(order.subtotal + deliveryFee)
    await tx
      .update(orders)
      .set({
        status: 'confirmed',
        confirmedAt: new Date(),
        confirmedByUserId: 'ai' in actor ? null : actor.id,
        deliveryFee,
        total,
      })
      .where(eq(orders.id, id))
    const units = lines.reduce((n, l) => n + l.quantity, 0)
    await addEvent(tx, {
      orderId: id,
      kind: 'confirmed',
      ...actorOf(actor),
      detail: `${units} ${units === 1 ? 'item' : 'items'} taken off stock`,
    })
    await addNote(tx, order.conversationId, `Order #${order.number} confirmed by ${actor.name}`)
    return order.id
  })
}

type Tracking = { courier?: string; trackingNumber?: string; trackingUrl?: string }
const trackingOf = (t: Tracking = {}) => ({
  courier: t.courier?.trim() || null,
  trackingNumber: t.trackingNumber?.trim() || null,
  trackingUrl: t.trackingUrl?.trim() || null,
})
const trackingText = (t: ReturnType<typeof trackingOf>) =>
  [t.courier, t.trackingNumber && `tracking ${t.trackingNumber}`].filter(Boolean).join(' · ')

/** Adds or changes how a shipped order is tracked. */
export async function setOrderTracking(db: Db, id: string, actor: Actor, tracking: Tracking) {
  const t = trackingOf(tracking)
  await db.transaction(async (tx) => {
    const [order] = await tx.update(orders).set(t).where(eq(orders.id, id)).returning({ number: orders.number })
    if (!order) throw new OrderError('Order not found')
    await addEvent(tx, {
      orderId: id,
      kind: 'updated',
      actorType: 'user',
      actorUserId: actor.id,
      detail: trackingText(t) ? `Tracking: ${trackingText(t)}` : 'Tracking removed',
    })
  })
}

export async function fulfillOrder(db: Db, id: string, actor: OrderActor, tracking?: Tracking) {
  return db.transaction(async (tx) => {
    const order = await lockOrder(tx, id, ['confirmed'], 'marked fulfilled')
    if (!order) return undefined
    const t = trackingOf(tracking)
    await tx
      .update(orders)
      .set({ status: 'fulfilled', fulfilledAt: new Date(), ...t })
      .where(eq(orders.id, id))
    await addEvent(tx, {
      orderId: id,
      kind: 'fulfilled',
      ...actorOf(actor),
      detail: trackingText(t) || undefined,
    })
    await addNote(tx, order.conversationId, `Order #${order.number} marked fulfilled by ${actor.name}`)
    return order.id
  })
}

/** Cancels a pending or confirmed order. Stock taken by a confirmed order goes back to the variants. */
export async function cancelOrder(db: Db, id: string, actor: OrderActor, reason?: string) {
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
    await addEvent(tx, {
      orderId: id,
      kind: 'cancelled',
      ...actorOf(actor),
      detail: reason || (order.status === 'confirmed' ? 'Items put back in stock' : null),
    })
    await addNote(
      tx,
      order.conversationId,
      `Order #${order.number} cancelled by ${actor.name}${reason ? `: ${reason}` : ''}`,
    )
    return order.id
  })
}

/**
 * Records money received for an order: a teammate marking it (the whole rest by default, or `amount`, e.g. an
 * advance), or an online payment its provider confirmed. Paid once the total is reached, partial before.
 */
export async function markOrderPaid(
  db: Db,
  id: string,
  actor: Actor | { via: string; amount: number },
  options: { amount?: number } = {},
) {
  return db.transaction(async (tx) => {
    const order = await lockOrder(tx, id, ['pending', 'confirmed', 'fulfilled'], 'marked paid')
    if (!order) return undefined
    if (order.paymentStatus === 'paid') throw new OrderError(`Order #${order.number} is already paid`)
    const online = 'via' in actor
    const due = order.total - order.amountPaid
    const received = online ? actor.amount : Math.min(options.amount ?? due, due)
    if (!(received > 0)) throw new OrderError('Enter the amount received')
    const amountPaid = order.amountPaid + received
    // Cents of rounding never leave an order looking part-paid.
    const full = amountPaid >= order.total - 0.005
    const money = (n: number) => formatMoney(n, order.currency)
    const rest = full ? '' : `, ${money(order.total - amountPaid)} still due`
    await tx
      .update(orders)
      .set({
        paymentStatus: full ? 'paid' : 'partial',
        amountPaid,
        ...(full ? { paidAt: new Date() } : {}),
        ...(online && !order.paymentMethod ? { paymentMethod: actor.via } : {}),
        // Paid online: it isn't cash on delivery.
        ...(online && order.paysOnDelivery === null ? { paysOnDelivery: false } : {}),
      })
      .where(eq(orders.id, id))
    await addEvent(tx, {
      orderId: id,
      kind: 'paid',
      actorType: online ? 'system' : 'user',
      actorUserId: online ? null : actor.id,
      detail: `${money(received)}${online ? ` via ${actor.via}` : ''}${rest}`,
    })
    await addNote(
      tx,
      order.conversationId,
      online
        ? `Order #${order.number}: ${money(received)} paid online via ${actor.via}${rest}`
        : `Order #${order.number}: ${money(received)} marked received by ${actor.name}${rest}`,
    )
    return order.id
  })
}
