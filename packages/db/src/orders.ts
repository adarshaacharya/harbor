import {
  depositFor,
  formatMoney,
  MAX_ORDER_TAGS,
  type OrderChangePlan,
  type OrderEvent,
  type OrderField,
  type OrderStatus,
  type OrdersSummary,
  type OrderTagCount,
  type OrderView,
  standardPhone,
  type TablePage,
  type TableQuery,
  taxLine,
} from '@harbor/shared'
import { and, asc, desc, eq, gte, inArray, lt, or, sql } from 'drizzle-orm'
import { users } from './auth-schema.ts'
import { openOffers } from './bargain.ts'
import { tagOrderFromChat } from './chat-links.ts'
import { codChecks } from './cod-checks.ts'
import { askReferralReward, checkDiscountCode, rediscount } from './discounts.ts'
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
import { stockReason } from './stock-moves.ts'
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
  /** Short tags from the shop's rules ("gift wrap"); added to any the order has. */
  tags?: string[]
  /** Details the AI guessed or found unclear; the AI always sends them, so a resent order replaces the marks. */
  unsure?: OrderField[]
  /** The delivery fee the AI picked from the shop's delivery rules, and which rule; checked by the caller. */
  delivery?: { fee: number; rule: string }
  /** One of the shop's discount codes; a code that doesn't work is an error. Left out, a resent order keeps its code. */
  discountCode?: string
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
  returned: 'order.returned',
  delivered: 'order.delivered',
  attempt_failed: 'order.attempt_failed',
  out_for_delivery: 'order.out_for_delivery',
  late: 'order.late',
  customer_confirmed: 'order.customer_confirmed',
  pay_by: 'order.pay_by_set',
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
/**
 * The customer's latest message in a chat and the shop's message just before it, which it answers (usually the order
 * recap): kept together on the order as proof of what they agreed to. Read here, never written by the AI. A reaction
 * answers the message it is on ("Reacted 👍" to that recap); one they took back is no answer.
 */
export async function customerSaid(db: Db | Tx, conversationId: string | null) {
  if (!conversationId) return null
  const [said] = await db
    .select({ content: messages.content, attachments: messages.attachments, at: messages.createdAt })
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, conversationId),
        eq(messages.senderType, 'contact'),
        eq(messages.isPrivate, false),
      ),
    )
    .orderBy(desc(messages.createdAt))
    .limit(1)
  if (!said) return null
  const reaction = said.attachments.find((a) => a.reaction)
  if (reaction?.reaction?.removed) return null
  const sticker = said.attachments.find((a) => a.type === 'sticker' && a.emoji)
  const quote = said.content || (reaction ? `Reacted ${reaction.emoji}` : sticker ? `Sticker ${sticker.emoji}` : '')
  const [asked] = await db
    .select({ content: messages.content })
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, conversationId),
        eq(messages.direction, 'outbound'),
        eq(messages.isPrivate, false),
        reaction?.reaction ? eq(messages.externalId, reaction.reaction.to) : lt(messages.createdAt, said.at),
      ),
    )
    .orderBy(desc(messages.createdAt))
    .limit(1)
  return { quote: quote.slice(0, 500), asked: asked?.content.slice(0, 1000) || null, at: said.at }
}

/** The customer's words and what they answered, for an order event; nothing when they have said nothing. */
async function saidOnEvent(tx: Tx, conversationId: string | null) {
  const said = await customerSaid(tx, conversationId)
  return said?.quote ? { quote: said.quote, asked: said.asked } : { quote: null, asked: null }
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
      preorderDays: products.preorderDays,
      depositPercent: products.preorderDeposit,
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
    // More than is in stock is a pre-order where the product takes them; otherwise it's refused.
    const preorder = quantity > v.stock && v.preorderDays !== null
    if (!preorder && v.stock <= 0) throw new OrderError(`${name} is out of stock`)
    if (!preorder && quantity > v.stock) throw new OrderError(`Only ${v.stock} left of ${name}`)
    const agreed = offers.get(v.id)?.price
    const unitPrice = agreed != null && agreed < v.price ? agreed : v.price
    return { variantId: v.id, productName: v.productName, variantLabel: v.label, unitPrice, quantity, preorder }
  })
  const subtotal = money(lines.reduce((sum, l) => sum + l.unitPrice * l.quantity, 0))
  const units = lines.reduce((n, l) => n + l.quantity, 0)
  const shares = lines.map((l, i) => ({ ...l, depositPercent: variants[i]?.depositPercent ?? null }))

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
    unsureFields: input.unsure,
  }

  const placed = await db.transaction(async (tx) => {
    const [existing] = input.conversationId
      ? await tx
          .select({
            id: orders.id,
            number: orders.number,
            deliveryFee: orders.deliveryFee,
            discountCode: orders.discountCode,
            tags: orders.tags,
          })
          .from(orders)
          .where(and(eq(orders.conversationId, input.conversationId), eq(orders.status, 'pending')))
          .for('update')
      : []

    if (existing && input.replacePending === false) {
      throw new OrderError(`This chat already has order #${existing.number} waiting for approval`)
    }
    // The shop's discount code, checked and worked out here. A code the order already had is dropped quietly when
    // it no longer fits the new items; a code named now that doesn't work is an error the caller reports.
    let off: { discount: number; discountCode: string | null; tax?: number; taxIncluded?: boolean } = {
      discount: 0,
      discountCode: null,
    }
    const code = input.discountCode ?? existing?.discountCode
    if (code) {
      const check = await checkDiscountCode(tx, {
        code,
        subtotal,
        contactId: input.contactId,
        notOrderId: existing?.id,
        variantIds: lines.map((l) => l.variantId),
      })
      if (check.works) off = { discount: check.amount, discountCode: check.code }
      else if (input.discountCode) throw new OrderError(`Code ${check.code}: ${check.reason}`)
    }
    // The shop's tax on what's left after the discount, worked out here; added to the total unless prices include it.
    const taxed = taxLine(await shopTax(tx), subtotal - off.discount)
    const added = taxed.taxIncluded ? 0 : taxed.tax
    off = { ...off, ...taxed }
    let order: { id: string; number: number }
    let total = money(subtotal - off.discount + added)
    if (existing) {
      // Fields left out keep their earlier values (the AI often resends only what changed).
      const changes = Object.fromEntries(Object.entries(details).filter(([, v]) => v !== undefined))
      const fee = input.delivery ? input.delivery.fee : existing.deliveryFee
      total = money(subtotal - off.discount + added + fee)
      await tx
        .update(orders)
        .set({
          ...changes,
          currency,
          subtotal,
          ...off,
          total,
          deposit: depositFor(shares, total),
          ...(input.tags ? { tags: cleanTags([...existing.tags, ...input.tags]) } : {}),
          ...(input.delivery ? { deliveryFee: fee, deliveryFeeRule: input.delivery.rule } : {}),
        })
        .where(eq(orders.id, existing.id))
      await tx.delete(orderItems).where(eq(orderItems.orderId, existing.id))
      order = existing
    } else {
      if (input.delivery) total = money(subtotal - off.discount + added + input.delivery.fee)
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
          ...off,
          total,
          deposit: depositFor(shares, total),
          tags: cleanTags(input.tags ?? []),
          ...(input.delivery ? { deliveryFee: input.delivery.fee, deliveryFeeRule: input.delivery.rule } : {}),
        })
        .returning({ id: orders.id, number: orders.number })
      if (!created) throw new Error('order insert failed')
      order = created
    }
    await tx.insert(orderItems).values(await withCosts(tx, lines, order.id))
    await addEvent(tx, {
      orderId: order.id,
      kind: existing ? 'updated' : 'placed',
      actorType: input.createdBy,
      actorUserId: input.actorUserId,
      detail: `${units} ${units === 1 ? 'item' : 'items'} · ${formatMoney(total, currency)}`,
      ...(input.createdBy === 'ai' ? await saidOnEvent(tx, input.conversationId) : {}),
    })

    const by = input.createdBy === 'ai' ? 'AI' : 'a teammate'
    await addNote(
      tx,
      input.conversationId,
      `Order #${order.number} ${existing ? 'updated' : 'placed'} by ${by} · ${formatMoney(total, currency)} · awaiting approval`,
    )
    return { ...order, updated: Boolean(existing), currency, total, ...off, lines }
  })
  // Where the chat came from (a story link, a flyer), kept on the order for the link's sales.
  await tagOrderFromChat(db, placed.id, input.conversationId)
  return placed
}

async function toViews(db: Db, rows: { order: typeof orders.$inferSelect; contact: typeof contacts.$inferSelect }[]) {
  if (rows.length === 0) return []
  const ids = rows.map((r) => r.order.id)
  const [items, events, channels, checks] = await Promise.all([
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
    codChecks(
      db,
      rows.map((r) => r.order),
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
      discount: o.discount,
      discountCode: o.discountCode,
      tax: o.tax,
      taxIncluded: o.taxIncluded,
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
      askAdvance: o.askAdvance,
      deposit: o.deposit,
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
          preorder: i.preorder,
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
            asked: e.asked,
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
      labelUrl: o.courierLabelUrl,
      cancelledAt: o.cancelledAt?.toISOString() ?? null,
      customerConfirmedAt: o.customerConfirmedAt?.toISOString() ?? null,
      unsure: o.unsureFields,
      deliveredAt: o.deliveredAt?.toISOString() ?? null,
      payBy: o.payBy,
      returnedAt: o.returnedAt?.toISOString() ?? null,
      returnReason: o.returnReason,
      courierStatus: o.courierStatus,
      courierStage: o.courierStage,
      codChecks: checks.get(o.id) ?? [],
      cantChange: changeBlocker(o),
      tags: o.tags,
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
  tags: { variant: 'tags', sql: orders.tags },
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
 * One page of orders for the Orders table: search (order #, customer, phone, item, tag), column filters and sort, run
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
        sql`exists (select 1 from unnest(${orders.tags}) t where t ilike ${likePattern(term)})`,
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

/** The Orders page's headline numbers over every order; money is added up per currency, never across. */
export async function ordersSummary(db: Db): Promise<OrdersSummary> {
  const [settings] = await db.select({ currency: workspaceSettings.currency }).from(workspaceSettings)
  const currency = settings?.currency ?? 'USD'
  const week = sql`${orders.createdAt} > now() - interval '7 days'`
  const sold = sql`${week} and ${orders.status} in ('confirmed', 'fulfilled')`
  const [[counts], money, daily, byStatus] = await Promise.all([
    db
      .select({
        pendingCount: sql<number>`count(*) filter (where ${orders.status} = 'pending')::int`,
        pendingOldest: sql<string | null>`min(${orders.createdAt}) filter (where ${orders.status} = 'pending')`,
        shipCount: sql<number>`count(*) filter (where ${orders.status} = 'confirmed')::int`,
        weekCount: sql<number>`count(*) filter (where ${week} and ${orders.status} <> 'cancelled')::int`,
        weekAi: sql<number>`count(*) filter (where ${week} and ${orders.status} <> 'cancelled' and ${orders.createdBy} = 'ai')::int`,
        soldCount: sql<number>`count(*) filter (where ${sold})::int`,
      })
      .from(orders),
    db
      .select({
        currency: orders.currency,
        pending: sql<number>`coalesce(sum(${orders.total}) filter (where ${orders.status} = 'pending'), 0)::float`,
        toShip: sql<number>`coalesce(sum(${orders.total}) filter (where ${orders.status} = 'confirmed'), 0)::float`,
        sold: sql<number>`coalesce(sum(${orders.total}) filter (where ${sold}), 0)::float`,
        soldCount: sql<number>`count(*) filter (where ${sold})::int`,
      })
      .from(orders)
      .where(inArray(orders.status, ['pending', 'confirmed', 'fulfilled']))
      .groupBy(orders.currency),
    db
      .select({
        currency: orders.currency,
        daysAgo: sql<number>`least(6, floor(extract(epoch from now() - ${orders.createdAt}) / 86400))::int`,
        total: sql<number>`sum(${orders.total})::float`,
      })
      .from(orders)
      .where(sold)
      .groupBy(orders.currency, sql`2`),
    countOrdersByStatus(db),
  ])
  const per = (key: 'pending' | 'toShip' | 'sold') =>
    Object.fromEntries(money.filter((m) => m[key] !== 0).map((m) => [m.currency, m[key]]))
  // The chart shows one currency: the shop's, or the one most sales were in when it had none this week.
  const busiest = money.filter((m) => m.soldCount > 0).sort((a, b) => b.soldCount - a.soldCount)[0]
  const dailyCurrency = money.some((m) => m.currency === currency && m.soldCount > 0)
    ? currency
    : (busiest?.currency ?? currency)
  const days = Array.from({ length: 7 }, () => 0)
  for (const d of daily.filter((d) => d.currency === dailyCurrency)) days[6 - d.daysAgo] = d.total
  const pending = per('pending')
  const toShip = per('toShip')
  const soldTotals = per('sold')
  return {
    currency,
    pending: {
      count: counts?.pendingCount ?? 0,
      total: pending[currency] ?? 0,
      totals: pending,
      oldestAt: counts?.pendingOldest ? new Date(counts.pendingOldest).toISOString() : null,
    },
    toShip: { count: counts?.shipCount ?? 0, total: toShip[currency] ?? 0, totals: toShip },
    week: {
      count: counts?.weekCount ?? 0,
      byAi: counts?.weekAi ?? 0,
      sold: counts?.soldCount ?? 0,
      soldTotal: soldTotals[currency] ?? 0,
      soldTotals,
      daily: days,
      dailyCurrency,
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
/**
 * Order lines ready to save, each with what one cost the shop: the cost a line already had when the item stays on a
 * changed order (it was sold at that cost), else the variant's cost price now.
 */
async function withCosts<L extends { variantId: string | null }>(
  tx: Tx,
  lines: L[],
  orderId: string,
  kept: { variantId: string | null; unitCost: number | null }[] = [],
) {
  const ids = lines.flatMap((l) => (l.variantId ? [l.variantId] : []))
  const now = ids.length
    ? await tx
        .select({ id: productVariants.id, cost: productVariants.costPrice })
        .from(productVariants)
        .where(inArray(productVariants.id, ids))
    : []
  const cost = (variantId: string | null) =>
    kept.find((k) => k.variantId === variantId && k.unitCost !== null)?.unitCost ??
    now.find((v) => v.id === variantId)?.cost ??
    null
  return lines.map((l) => ({ ...l, orderId, unitCost: cost(l.variantId) }))
}

async function lockOrder(tx: Tx, id: string, allowed: OrderStatus[], action: string) {
  const [order] = await tx.select().from(orders).where(eq(orders.id, id)).for('update')
  if (!order) return undefined
  if (!allowed.includes(order.status)) {
    throw new OrderError(`Order #${order.number} is ${order.status}, so it cannot be ${action}`)
  }
  return order
}

/**
 * Sets or clears the day the customer said they'd pay by (sold on credit, or a promise made in chat). Not money, so
 * the AI may record it; it shows in the order's history, and a new day starts the shop's payment reminders.
 */
export async function setPayBy(db: Db, id: string, payBy: string | null, actor: OrderActor, quote?: string) {
  return db.transaction(async (tx) => {
    const order = await lockOrder(tx, id, ['pending', 'confirmed', 'fulfilled'], 'given a day to pay by')
    if (!order) return undefined
    if (order.paymentStatus === 'paid') throw new OrderError(`Order #${order.number} is already paid`)
    if (order.payBy === payBy) return order
    await tx.update(orders).set({ payBy }).where(eq(orders.id, id))
    const event = {
      orderId: id,
      kind: 'pay_by' as const,
      ...actorOf(actor),
      detail: payBy,
      quote: quote?.slice(0, 500) || null,
    }
    // Taking the day off is history only: nothing should start reminding.
    if (payBy) await addEvent(tx, event)
    else await tx.insert(orderEvents).values(event)
    return { ...order, payBy }
  })
}

/** Records that the customer got a sent order (they said so, or the courier did). Not money: no approval. */
export async function markDelivered(db: Db, id: string, actor: OrderActor, quote?: string) {
  return db.transaction(async (tx) => {
    const order = await lockOrder(tx, id, ['confirmed', 'fulfilled'], 'marked delivered')
    if (!order) return undefined
    if (order.deliveredAt) return order.id
    if (order.returnedAt)
      throw new OrderError(`Order #${order.number} came back undelivered, so it cannot be delivered`)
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

/**
 * Records that the customer confirmed the delivery details of an order not yet sent, in their own words (`quote`,
 * taken from their message by code, not written by the AI). Confirming again after a change records it again.
 */
export async function markCustomerConfirmed(db: Db, id: string, said: { quote: string; asked: string | null }) {
  return db.transaction(async (tx) => {
    const order = await lockOrder(tx, id, ['pending', 'confirmed'], 'confirmed by the customer')
    if (!order) return undefined
    await tx.update(orders).set({ customerConfirmedAt: new Date() }).where(eq(orders.id, id))
    await addEvent(tx, {
      orderId: id,
      kind: 'customer_confirmed',
      actorType: 'contact',
      quote: said.quote.slice(0, 500),
      asked: said.asked?.slice(0, 1000) ?? null,
    })
    return order.id
  })
}

/**
 * Asks the shop's cash-on-delivery advance on an order not yet sent, even under the advance's minimum, because one of
 * the shop's skills said to; `why` is the AI's few words, noted for the team in the chat. Only for an order with
 * nothing paid yet. The amount is still worked out from the shop's advance setting (payments' amountsDue).
 */
export async function askOrderAdvance(db: Db, id: string, why: string) {
  return db.transaction(async (tx) => {
    const order = await lockOrder(tx, id, ['pending', 'confirmed'], 'asked for an advance')
    if (!order) return undefined
    if (order.amountPaid > 0) throw new OrderError(`Order #${order.number} already has a payment`)
    if (!order.askAdvance) {
      await tx.update(orders).set({ askAdvance: true }).where(eq(orders.id, id))
      await addNote(tx, order.conversationId, `Advance asked on order #${order.number}: ${why.slice(0, 200)}`)
    }
    return order.id
  })
}

/**
 * Records that a sent order came back undelivered (refused, customer not reachable, wrong address): the courier's
 * tracking said so, or a teammate did. Stock is not put back, since a returned parcel may be damaged; the team
 * restocks it themselves. The `order.returned` event lets routines act on it.
 */
export async function markReturned(db: Db, id: string, actor: OrderActor, reason?: string) {
  return db.transaction(async (tx) => {
    const order = await lockOrder(tx, id, ['fulfilled'], 'marked returned')
    if (!order) return undefined
    if (order.returnedAt) return order.id
    if (order.deliveredAt)
      throw new OrderError(`Order #${order.number} was delivered, so it cannot come back undelivered`)
    const why = reason?.trim().slice(0, 300) || null
    await tx.update(orders).set({ returnedAt: new Date(), returnReason: why }).where(eq(orders.id, id))
    await addEvent(tx, { orderId: id, kind: 'returned', ...actorOf(actor), detail: why })
    await addNote(
      tx,
      order.conversationId,
      `Order #${order.number} came back undelivered${why ? `: ${why}` : ''} (${actor.name})`,
    )
    return order.id
  })
}

/**
 * The courier tried to deliver a sent order and couldn't, in its own words (`reason`), but still has the parcel: a
 * chance to reach the customer before it comes back. Nothing changes on a parcel already delivered or back.
 */
export async function markAttemptFailed(db: Db, id: string, actor: OrderActor, reason: string) {
  return db.transaction(async (tx) => {
    const order = await lockOrder(tx, id, ['fulfilled'], 'marked as not delivered yet')
    if (!order || order.deliveredAt || order.returnedAt) return undefined
    const why = reason.trim().slice(0, 300)
    await addEvent(tx, { orderId: id, kind: 'attempt_failed', ...actorOf(actor), detail: why })
    await addNote(tx, order.conversationId, `Order #${order.number} couldn’t be delivered yet: ${why} (${actor.name})`)
    return order.id
  })
}

/** The courier says a sent order is with the rider and arrives today, in its own words. History only, no note. */
export async function markOutForDelivery(db: Db, id: string, actor: OrderActor, status: string) {
  return db.transaction(async (tx) => {
    const order = await lockOrder(tx, id, ['fulfilled'], 'marked out for delivery')
    if (!order || order.deliveredAt || order.returnedAt) return undefined
    await addEvent(tx, {
      orderId: id,
      kind: 'out_for_delivery',
      ...actorOf(actor),
      detail: status.trim().slice(0, 300),
    })
    return order.id
  })
}

/**
 * A sent order is taking longer than the shop's parcels usually do (`usual`, e.g. "usually arrives in 3 days"): once
 * per order, so the team can chase the courier and the customer hears before they worry.
 */
export async function markLate(db: Db, id: string, usual: string) {
  return db.transaction(async (tx) => {
    const order = await lockOrder(tx, id, ['fulfilled'], 'marked late')
    if (!order || order.deliveredAt || order.returnedAt) return undefined
    const [seen] = await tx
      .select({ id: orderEvents.id })
      .from(orderEvents)
      .where(and(eq(orderEvents.orderId, id), eq(orderEvents.kind, 'late')))
      .limit(1)
    if (seen) return undefined
    await addEvent(tx, { orderId: id, kind: 'late', actorType: 'system', detail: usual })
    await addNote(tx, order.conversationId, `Order #${order.number} is taking longer than usual to arrive: ${usual}`)
    return order.id
  })
}

/** Approves a pending order and takes its items off stock. Fails without changes if anything ran out. */
export async function confirmOrder(db: Db, id: string, actor: OrderActor, options: { deliveryFee?: number } = {}) {
  const confirmed = await db.transaction(async (tx) => {
    const order = await lockOrder(tx, id, ['pending'], 'confirmed')
    if (!order) return undefined
    const lines = await tx.select().from(orderItems).where(eq(orderItems.orderId, id))

    await stockReason(tx, 'sale', `#${order.number}`)
    for (const line of lines) {
      const name = itemName(line.productName, line.variantLabel)
      if (!line.variantId) throw new OrderError(`${name} is no longer in the catalogue`)
      // A pre-order is made or arrives later: it was never in stock to take.
      if (line.preorder) continue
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
    const total = money(order.subtotal - order.discount + (order.taxIncluded ? 0 : order.tax) + deliveryFee)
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
  // A friend ordered with someone's referral code: their thank-you waits for the owner on Home.
  if (confirmed) {
    await askReferralReward(db, confirmed)
  }
  return confirmed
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
      await stockReason(tx, 'cancelled', `#${order.number}`)
      const lines = await tx.select().from(orderItems).where(eq(orderItems.orderId, id))
      for (const line of lines) {
        if (!line.variantId || line.preorder) continue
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
      amount: received,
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

/**
 * A change to an order already placed: its whole new item list (swap a size, add or drop items, change how many),
 * delivery details, how they pay, or the delivery charge for a new address. Fields left out stay as they are.
 */
export type OrderChange = {
  items?: { variantId: string; quantity: number }[]
  customerName?: string
  phone?: string
  address?: string
  city?: string
  paysOnDelivery?: boolean
  paymentMethod?: string
  /** The charge for the new address from the shop's delivery rules and which rule (null: a teammate typed it); checked by the caller. */
  delivery?: { fee: number; rule: string | null }
}

export type { OrderChangePlan }

/** Orders that can't change here: the team handles them (sent, with a courier, or from the shop's own store). */
export function changeBlocker(
  order: Pick<typeof orders.$inferSelect, 'number' | 'status' | 'trackingNumber' | 'courier' | 'externalOrderId'>,
) {
  if (order.status !== 'pending' && order.status !== 'confirmed')
    return `Order #${order.number} is ${order.status}, so it can’t be changed`
  if (order.trackingNumber || order.courier) return `Order #${order.number} is already booked with a courier`
  if (order.externalOrderId) return `Order #${order.number} is from the shop’s website, so the team changes it there`
  return null
}

/**
 * Works out a change against the catalogue and stock as they are now, without saving it. Prices come from the
 * catalogue; an item that was already on the order keeps its price if that was lower (a bargain stays agreed).
 * Stock a confirmed order already holds counts as available to it.
 */
async function planChange(tx: Tx | Db, order: typeof orders.$inferSelect, change: OrderChange) {
  const blocked = changeBlocker(order)
  if (blocked) throw new OrderError(blocked)
  const oldLines = await tx.select().from(orderItems).where(eq(orderItems.orderId, order.id))
  const fmt = (n: number) => formatMoney(n, order.currency)
  const changes: string[] = []
  let lines = oldLines.map((l) => ({
    variantId: l.variantId,
    productName: l.productName,
    variantLabel: l.variantLabel,
    unitPrice: l.unitPrice,
    quantity: l.quantity,
    preorder: l.preorder,
  }))

  // Each pre-ordered line's deposit share, when the items change; otherwise the order keeps its deposit.
  let shares: Parameters<typeof depositFor>[0] | null = null
  if (change.items) {
    const quantities = new Map<string, number>()
    for (const item of change.items)
      quantities.set(item.variantId, (quantities.get(item.variantId) ?? 0) + item.quantity)
    if (quantities.size === 0) throw new OrderError('An order needs at least one item')
    const variants = await tx
      .select({
        id: productVariants.id,
        label: productVariants.label,
        price: productVariants.price,
        stock: productVariants.stock,
        productName: products.name,
        currency: products.currency,
        preorderDays: products.preorderDays,
        depositPercent: products.preorderDeposit,
      })
      .from(productVariants)
      .innerJoin(products, eq(products.id, productVariants.productId))
      .where(and(inArray(productVariants.id, [...quantities.keys()]), eq(products.active, true)))
    if (variants.length !== quantities.size) throw new OrderError('One or more items are not in the catalogue')
    if (variants.some((v) => v.currency !== order.currency))
      throw new OrderError('All items in one order must share a currency')
    const held = new Map<string, { quantity: number; unitPrice: number }>()
    for (const l of oldLines)
      if (l.variantId)
        held.set(l.variantId, {
          quantity: (held.get(l.variantId)?.quantity ?? 0) + l.quantity,
          unitPrice: Math.min(held.get(l.variantId)?.unitPrice ?? l.unitPrice, l.unitPrice),
        })
    lines = variants.map((v) => {
      const quantity = quantities.get(v.id) ?? 0
      const name = itemName(v.productName, v.label)
      const had = held.get(v.id)
      // A confirmed order already took its own items off stock (pre-ordered ones it never took).
      const wasTaken = oldLines.some((l) => l.variantId === v.id && !l.preorder)
      const available = v.stock + (order.status === 'confirmed' && wasTaken ? (had?.quantity ?? 0) : 0)
      const preorder = quantity > available && v.preorderDays !== null
      if (!preorder && available <= 0) throw new OrderError(`${name} is out of stock`)
      if (!preorder && quantity > available) throw new OrderError(`Only ${available} left of ${name}`)
      const unitPrice = had && had.unitPrice < v.price ? had.unitPrice : v.price
      return { variantId: v.id, productName: v.productName, variantLabel: v.label, unitPrice, quantity, preorder }
    })
    shares = lines.map((l, i) => ({ ...l, depositPercent: variants[i]?.depositPercent ?? null }))
    const describe = (ls: { productName: string; variantLabel: string; quantity: number }[]) =>
      ls.map((l) => `${itemName(l.productName, l.variantLabel)} ×${l.quantity}`).join(', ')
    const before = describe(oldLines)
    const after = describe(lines)
    if (before !== after) changes.push(`Items: ${before} → ${after}`)
  }

  const [shop] = await tx.select({ country: workspaceSettings.country }).from(workspaceSettings)
  const fields = {
    customerName: change.customerName,
    phone: change.phone ? (standardPhone(change.phone, shop?.country) ?? change.phone) : undefined,
    address: change.address,
    city: change.city,
    paymentMethod: change.paymentMethod,
    paysOnDelivery: change.paysOnDelivery,
  }
  const LABELS = {
    customerName: 'Name',
    phone: 'Phone',
    address: 'Address',
    city: 'City',
    paymentMethod: 'Payment',
    paysOnDelivery: 'Cash on delivery',
  } as const
  const set: Partial<typeof orders.$inferInsert> = {}
  for (const [key, value] of Object.entries(fields) as [keyof typeof fields, string | boolean | undefined][]) {
    if (value === undefined || value === order[key]) continue
    Object.assign(set, { [key]: value })
    const show = (v: unknown) => (typeof v === 'boolean' ? (v ? 'yes' : 'no') : v ? String(v) : 'none')
    changes.push(`${LABELS[key]}: ${show(order[key])} → ${show(value)}`)
  }

  const deliveryFee = change.delivery ? change.delivery.fee : order.deliveryFee
  if (deliveryFee !== order.deliveryFee) changes.push(`Delivery: ${fmt(order.deliveryFee)} → ${fmt(deliveryFee)}`)
  const subtotal = money(lines.reduce((sum, l) => sum + l.unitPrice * l.quantity, 0))
  // The order's code is worked out again on the new items, or dropped once it no longer fits them.
  const off =
    subtotal === order.subtotal
      ? { discount: order.discount, discountCode: order.discountCode }
      : await rediscount(
          tx,
          order,
          subtotal,
          lines.map((l) => l.variantId),
        )
  if (order.discountCode && !off.discountCode) changes.push(`Code ${order.discountCode} no longer applies`)
  else if (off.discount !== order.discount) changes.push(`Discount: ${fmt(order.discount)} → ${fmt(off.discount)}`)
  Object.assign(set, off)
  const taxed = taxLine(await shopTax(tx), subtotal - off.discount)
  Object.assign(set, taxed)
  const total = money(subtotal - off.discount + (taxed.taxIncluded ? 0 : taxed.tax) + deliveryFee)
  if (total !== order.total) changes.push(`Total: ${fmt(order.total)} → ${fmt(total)}`)
  set.deposit = shares
    ? depositFor(shares, total)
    : order.deposit === null
      ? null
      : Math.min(order.deposit, Math.ceil(total))
  if (set.deposit !== order.deposit)
    changes.push(`Deposit: ${order.deposit ? fmt(order.deposit) : 'none'} → ${set.deposit ? fmt(set.deposit) : 'none'}`)
  const plan: OrderChangePlan = {
    orderId: order.id,
    number: order.number,
    status: order.status,
    currency: order.currency,
    changes,
    total,
    totalBefore: order.total,
    refundOwed: money(Math.max(0, order.amountPaid - total)),
    balanceDue: order.amountPaid > 0 ? money(Math.max(0, total - order.amountPaid)) : 0,
  }
  return { plan, lines, oldLines, set, subtotal, deliveryFee }
}

/** What a change would do to the order, checked against the catalogue and stock now; nothing is saved. */
export async function previewOrderChange(db: Db, id: string, change: OrderChange): Promise<OrderChangePlan> {
  const [order] = await db.select().from(orders).where(eq(orders.id, id))
  if (!order) throw new OrderError('Order not found')
  return (await planChange(db, order, change)).plan
}

/** How many times the Sales agent has changed this order already (a loop goes to the team). */
export async function aiOrderChanges(db: Db, id: string) {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(orderEvents)
    .where(and(eq(orderEvents.orderId, id), eq(orderEvents.kind, 'updated'), eq(orderEvents.actorType, 'ai')))
  return row?.count ?? 0
}

/**
 * Changes a pending or confirmed order, all at once or not at all: a confirmed order puts its old items back on
 * stock and takes the new ones, so nothing is double-counted. Money already paid stays; the payment status
 * follows the new total. Recorded in the order's history with the customer's own words when the AI made it.
 */
export async function changeOrder(db: Db, id: string, actor: OrderActor, change: OrderChange) {
  return db.transaction(async (tx) => {
    const order = await lockOrder(tx, id, ['pending', 'confirmed'], 'changed')
    if (!order) throw new OrderError('Order not found')
    const { plan, lines, oldLines, set, subtotal, deliveryFee } = await planChange(tx, order, change)
    if (plan.changes.length === 0) throw new OrderError('Nothing would change')

    if (change.items) {
      if (order.status === 'confirmed') {
        await stockReason(tx, 'order change', `#${order.number}`)
        for (const l of oldLines) {
          if (!l.variantId || l.preorder) continue
          await tx
            .update(productVariants)
            .set({ stock: sql`${productVariants.stock} + ${l.quantity}` })
            .where(eq(productVariants.id, l.variantId))
        }
        for (const l of lines) {
          if (l.preorder) continue
          const [taken] = await tx
            .update(productVariants)
            .set({ stock: sql`${productVariants.stock} - ${l.quantity}` })
            .where(and(eq(productVariants.id, l.variantId as string), gte(productVariants.stock, l.quantity)))
            .returning({ id: productVariants.id })
          if (!taken) throw new OrderError(`Not enough left of ${itemName(l.productName, l.variantLabel)}`)
        }
      }
      await tx.delete(orderItems).where(eq(orderItems.orderId, id))
      await tx.insert(orderItems).values(await withCosts(tx, lines, id, oldLines))
    }
    const paymentStatus =
      order.amountPaid <= 0 ? 'unpaid' : order.amountPaid >= plan.total ? 'paid' : ('partial' as const)
    await tx
      .update(orders)
      .set({
        ...set,
        subtotal,
        total: plan.total,
        deliveryFee,
        ...(change.delivery ? { deliveryFeeRule: change.delivery.rule } : {}),
        paymentStatus,
      })
      .where(eq(orders.id, id))
    await addEvent(tx, {
      orderId: id,
      kind: 'updated',
      ...actorOf(actor),
      detail: plan.changes.join(' · ').slice(0, 500),
      ...('ai' in actor ? await saidOnEvent(tx, order.conversationId) : {}),
    })
    await addNote(
      tx,
      order.conversationId,
      `Order #${order.number} changed by ${actor.name}: ${plan.changes.join('; ')}`,
    )
    return plan
  })
}

/**
 * Orders for a spreadsheet (accountant, courier): one row each with its items in one cell, newest first. `from` and
 * `to` bound when it was placed. Read straight from the tables, so thousands of orders stay one query.
 */
export async function ordersForExport(db: Db, filter: { status?: OrderStatus; from?: Date; to?: Date } = {}) {
  return db
    .select({
      number: orders.number,
      createdAt: orders.createdAt,
      status: orders.status,
      customerName: sql<string | null>`coalesce(${orders.customerName}, ${contacts.name})`,
      phone: sql<string | null>`coalesce(${orders.phone}, ${contacts.phone})`,
      address: orders.address,
      city: orders.city,
      items: sql<string>`(select string_agg(i.product_name || case when i.variant_label = 'Default' then '' else ' (' || i.variant_label || ')' end || ' x' || i.quantity, '; ' order by i.product_name) from ${orderItems} i where i.order_id = ${orders.id})`,
      currency: orders.currency,
      subtotal: orders.subtotal,
      discount: orders.discount,
      discountCode: orders.discountCode,
      tax: orders.tax,
      deliveryFee: orders.deliveryFee,
      total: orders.total,
      amountPaid: orders.amountPaid,
      paymentStatus: orders.paymentStatus,
      paysOnDelivery: orders.paysOnDelivery,
      courier: orders.courier,
      trackingNumber: orders.trackingNumber,
    })
    .from(orders)
    .innerJoin(contacts, eq(contacts.id, orders.contactId))
    .where(
      and(
        filter.status ? eq(orders.status, filter.status) : undefined,
        filter.from ? gte(orders.createdAt, filter.from) : undefined,
        filter.to ? sql`${orders.createdAt} < ${filter.to}` : undefined,
      ),
    )
    .orderBy(desc(orders.createdAt))
}

/** The shop's tax setting, or null when it charges none. */
async function shopTax(db: Db | Tx) {
  const [row] = await db.select({ tax: workspaceSettings.tax }).from(workspaceSettings)
  return row?.tax ?? null
}

/** Each tag once, trimmed, whatever its case (the first spelling stays), up to the most an order keeps. */
export function cleanTags(tags: string[]) {
  const seen = new Set<string>()
  return tags
    .map((t) => t.trim().replace(/\s+/g, ' ').slice(0, 30))
    .filter((t) => {
      const key = t.toLowerCase()
      if (!t || seen.has(key)) return false
      seen.add(key)
      return true
    })
    .slice(0, MAX_ORDER_TAGS)
}

/** Replaces an order's tags. Any order can be tagged, even a sent or cancelled one; tags are the team's notes. */
export async function setOrderTags(db: Db, id: string, tags: string[]) {
  const [row] = await db
    .update(orders)
    .set({ tags: cleanTags(tags) })
    .where(eq(orders.id, id))
    .returning({ id: orders.id })
  if (!row) throw new OrderError('Order not found')
}

/**
 * Tags in use on the shop's orders, most used first, matched without case (the most common spelling shown).
 */
export async function orderTagCounts(db: Db): Promise<OrderTagCount[]> {
  const { rows } = await db.execute<OrderTagCount>(sql`
    select (array_agg(tag order by n desc))[1] as tag, sum(n)::int as orders
    from (select tag, count(*) as n from ${orders}, unnest(${orders.tags}) tag group by tag) t
    group by lower(tag) order by orders desc, 1 limit 200`)
  return rows
}
