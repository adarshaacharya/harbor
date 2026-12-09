import {
  ConnectorProblem,
  findStoreOrder,
  storeCreateReturn,
  storeOrderLines,
  storeReceiveReturn,
} from '@harbor/connectors'
import {
  and,
  type Db,
  desc,
  eq,
  gte,
  inArray,
  logAiActivity,
  messages,
  notifyTeam,
  type OrderTrust,
  orderAccess,
  orderChecks,
  orderItems,
  products,
  productVariants,
  type Queue,
  requestApproval,
  returns,
  sql,
  stockReason,
} from '@harbor/db'
import { formatMoney, QUEUES, type ReturnItem, type ReturnJob, type ReturnWant } from '@harbor/shared'

/**
 * Returns and exchanges, agent-first: the Sales agent talks to the customer and reads the shop's own rules (its
 * Returns skill); this file holds the facts it can't guess (what was ordered, when it was sent, what's already
 * returned) and the steps code must do exactly (who decided, stock, the store, no refund above what was paid).
 */

export class ReturnProblem extends Error {}

export type ReturnRow = typeof returns.$inferSelect

/** One line of an order a customer may return, with how many are still returnable. */
export type ReturnableLine = {
  key: string
  name: string
  variant: string
  ordered: number
  returnable: number
  unitPrice: number
  orderItemId?: string
  storeLineId?: string
}

export type ReturnableOrder = {
  orderId: string | null
  /** How the chat showed the order is theirs: a claimed one never gets an automatic yes. */
  trust: OrderTrust
  storeOrderId: string | null
  orderNumber: number
  currency: string
  /** Days since it was sent, worked out here so the agent never does date maths. Null when not sent yet. */
  daysSinceShipped: number | null
  /** Days since the customer got it, when known (they said so, or the courier did). */
  daysSinceDelivered: number | null
  lines: ReturnableLine[]
  openReturns: { id: string; state: string; items: string[] }[]
}

const DAY = 86_400_000
const lineText = (i: { name: string; variant: string; quantity: number }) =>
  `${i.quantity}× ${i.name}${i.variant && i.variant !== 'Default' ? ` (${i.variant})` : ''}`

/** How many of each line earlier returns (not declined) already took, by line key. */
async function alreadyReturned(db: Db, where: ReturnType<typeof eq>, skipInStore: boolean) {
  const rows = await db
    .select({ items: returns.items, externalReturnId: returns.externalReturnId })
    .from(returns)
    .where(and(where, sql`${returns.state} <> 'declined'`))
  const taken = new Map<string, number>()
  for (const r of rows) {
    // Shopify already leaves returned items out of what's returnable; count only ours that aren't there yet.
    if (skipInStore && r.externalReturnId) continue
    for (const i of r.items) {
      const key = i.orderItemId ?? i.storeLineId
      if (key) taken.set(key, (taken.get(key) ?? 0) + i.quantity)
    }
  }
  return taken
}

/**
 * The order a customer wants to return from, if this chat may see it: one of their chat orders, or a website order
 * this chat opened with find-order. Explains why not otherwise.
 */
export async function returnableOrder(
  db: Db,
  ctx: { conversationId: string; contactId: string },
  orderNumber: number,
): Promise<ReturnableOrder | { problem: string }> {
  const access = await orderAccess(db, { ...ctx, orderNumber })
  const own = access?.order
  // A website order only the store has was opened with its number and phone or email: the weakest proof.
  const trust: OrderTrust = access?.trust ?? 'claimed'
  let storeOrderId = own?.externalOrderId ?? null
  if (!own) {
    const [opened] = await db
      .select({ id: orderChecks.id })
      .from(orderChecks)
      .where(
        and(
          eq(orderChecks.conversationId, ctx.conversationId),
          eq(orderChecks.orderNumber, orderNumber),
          eq(orderChecks.matched, true),
        ),
      )
      .limit(1)
    if (!opened) return { problem: 'Open the order first with find-order (its number and the phone or email on it).' }
    const found = await findStoreOrder(db, orderNumber).catch(() => null)
    if (!found) return { problem: 'That order is not in the online store; a teammate will help.' }
    storeOrderId = String(found.storeOrderId)
  }
  const openReturns = async (where: ReturnType<typeof eq>) =>
    (
      await db
        .select({ id: returns.id, state: returns.state, items: returns.items })
        .from(returns)
        .where(and(where, sql`${returns.state} in ('asked', 'accepted', 'received')`))
    ).map((r) => ({ id: r.id, state: r.state, items: r.items.map(lineText) }))

  // A website order (or a chat order sent on to the store): the store knows its lines and when it was sent.
  if (storeOrderId) {
    const store = await storeOrderLines(db, storeOrderId)
    const byOrder = eq(returns.storeOrderId, storeOrderId)
    const taken = await alreadyReturned(db, byOrder, true)
    return {
      orderId: own?.id ?? null,
      trust,
      storeOrderId,
      orderNumber,
      currency: store.currency,
      daysSinceShipped: store.shippedAt ? Math.floor((Date.now() - store.shippedAt.getTime()) / DAY) : null,
      daysSinceDelivered: own?.deliveredAt ? Math.floor((Date.now() - own.deliveredAt.getTime()) / DAY) : null,
      lines: store.lines.map((l) => ({
        key: l.storeLineId,
        name: l.name,
        variant: l.variant,
        ordered: l.quantity,
        returnable: Math.max(0, l.quantity - (taken.get(l.storeLineId) ?? 0)),
        unitPrice: l.unitPrice,
        storeLineId: l.storeLineId,
      })),
      openReturns: await openReturns(byOrder),
    }
  }
  if (!own) return { problem: 'No such order for this customer.' }
  const lines = await db.select().from(orderItems).where(eq(orderItems.orderId, own.id))
  const byOrder = eq(returns.orderId, own.id)
  const taken = await alreadyReturned(db, byOrder, false)
  return {
    orderId: own.id,
    trust,
    storeOrderId: null,
    orderNumber,
    currency: own.currency,
    daysSinceShipped:
      own.status === 'fulfilled' && own.fulfilledAt ? Math.floor((Date.now() - own.fulfilledAt.getTime()) / DAY) : null,
    daysSinceDelivered: own.deliveredAt ? Math.floor((Date.now() - own.deliveredAt.getTime()) / DAY) : null,
    lines: lines.map((l) => ({
      key: l.id,
      name: l.productName,
      variant: l.variantLabel,
      ordered: l.quantity,
      returnable: Math.max(0, l.quantity - (taken.get(l.id) ?? 0)),
      unitPrice: l.unitPrice,
      orderItemId: l.id,
    })),
    openReturns: await openReturns(byOrder),
  }
}

/** Photos the customer sent in this chat lately, for the owner to see on the request. */
async function recentPhotos(db: Db, conversationId: string) {
  const rows = await db
    .select({ attachments: messages.attachments })
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, conversationId),
        eq(messages.direction, 'inbound'),
        gte(messages.createdAt, new Date(Date.now() - 3 * DAY)),
      ),
    )
    .orderBy(desc(messages.createdAt))
    .limit(30)
  return rows
    .flatMap((r) => r.attachments)
    .flatMap((a) => (a.type === 'image' && a.url ? [a.url] : []))
    .slice(0, 4)
}

/**
 * Saves the request. Items and quantities must come from the order and still be returnable, so nothing is returned
 * twice and a refund can never be more than what those items cost.
 */
export async function startReturn(
  db: Db,
  ctx: { conversationId: string; contactId: string },
  input: {
    orderNumber: number
    items: { key: string; quantity: number }[]
    reason: string
    wants: ReturnWant
    exchangeFor?: string
    exchangeVariantId?: string
    fitsRules: boolean
    judgment: string
  },
) {
  const order = await returnableOrder(db, ctx, input.orderNumber)
  if ('problem' in order) throw new ReturnProblem(order.problem)
  if (order.daysSinceShipped === null) {
    throw new ReturnProblem(
      'This order hasn’t been sent yet, so it can’t be returned; it may still be changed or cancelled.',
    )
  }
  const items: ReturnItem[] = []
  for (const want of input.items) {
    const line = order.lines.find((l) => l.key === want.key)
    if (!line)
      throw new ReturnProblem(`No line ${want.key} on order #${order.orderNumber}; use the keys from check-return.`)
    if (want.quantity > line.returnable) {
      throw new ReturnProblem(`Only ${line.returnable} of ${line.name} can still be returned.`)
    }
    items.push({
      name: line.name,
      variant: line.variant,
      quantity: want.quantity,
      unitPrice: line.unitPrice,
      ...(line.orderItemId ? { orderItemId: line.orderItemId } : {}),
      ...(line.storeLineId ? { storeLineId: line.storeLineId } : {}),
    })
  }
  if (!items.length) throw new ReturnProblem('Say which items are coming back.')
  const amount = Math.round(items.reduce((sum, i) => sum + i.unitPrice * i.quantity, 0) * 100) / 100
  const [row] = await db
    .insert(returns)
    .values({
      conversationId: ctx.conversationId,
      contactId: ctx.contactId,
      orderId: order.orderId,
      storeOrderId: order.storeOrderId,
      orderNumber: order.orderNumber,
      currency: order.currency,
      items,
      amount,
      reason: input.reason,
      photos: await recentPhotos(db, ctx.conversationId),
      wants: input.wants,
      exchangeFor: input.wants === 'exchange' ? (input.exchangeFor ?? null) : null,
      exchangeVariantId: input.wants === 'exchange' ? await ownVariant(db, input.exchangeVariantId) : null,
      fitsRules: input.fitsRules,
      judgment: input.judgment,
    })
    .returning()
  if (!row) throw new Error('return insert failed')
  return { row, daysSinceShipped: order.daysSinceShipped, trust: order.trust }
}

/** One line for cards and notes: "1× Kurta (M) from #1024 · too small · wants size L". */
export function describeReturn(r: Pick<ReturnRow, 'items' | 'orderNumber' | 'reason' | 'wants' | 'exchangeFor'>) {
  const want =
    r.wants === 'refund'
      ? 'wants money back'
      : r.wants === 'replace'
        ? 'wants a replacement'
        : `wants ${r.exchangeFor ?? 'an exchange'}`
  return `${r.items.map(lineText).join(', ')} from #${r.orderNumber} · ${r.reason.slice(0, 120)} · ${want}`
}

/** Asks the owner (an approval card); the decision runs acceptReturn or declineReturn. */
export async function askOwnerAboutReturn(db: Db, row: ReturnRow, rule?: string) {
  await requestApproval(db, {
    kind: 'return',
    conversationId: row.conversationId,
    summary: `${describeReturn(row)}${row.fitsRules ? '' : ' · outside your rules'}`,
    text: row.judgment,
    photos: row.photos,
    payload: { returnId: row.id },
    rule,
  })
  await logAiActivity(db, {
    conversationId: row.conversationId,
    kind: 'return',
    summary: `Asked you about a return: ${describeReturn(row)}`,
  })
}

/** The agent (allowed to, and the second check agreed) or a teammate accepted it: the store hears too. */
export async function acceptReturn(db: Db, queue: Queue | null, id: string, by: { userId?: string; name: string }) {
  const [row] = await db
    .update(returns)
    .set({ state: 'accepted', decidedBy: by.userId ?? 'agent', decidedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(returns.id, id), eq(returns.state, 'asked')))
    .returning()
  if (!row) throw new ReturnProblem('This return was already decided')
  await holdExchange(db, row)
  if (row.storeOrderId) {
    const lines = row.items.filter((i) => i.storeLineId)
    try {
      const external = await storeCreateReturn(db, {
        storeOrderId: row.storeOrderId,
        items: lines.map((i) => ({ storeLineId: i.storeLineId as string, quantity: i.quantity })),
        reason: row.reason,
      })
      if (external) await db.update(returns).set({ externalReturnId: external }).where(eq(returns.id, id))
    } catch (err) {
      // The return still stands here; the owner adds it in the store by hand.
      if (!(err instanceof ConnectorProblem)) throw err
      await notifyTeam(db, {
        kind: 'approval',
        conversationId: row.conversationId,
        actorType: 'ai',
        body: `Return for #${row.orderNumber} accepted, but the store didn't record it: ${err.message}`,
      })
    }
  }
  await logAiActivity(db, {
    conversationId: row.conversationId,
    kind: 'return',
    summary: `${by.userId ? `${by.name} accepted` : 'Accepted (fits your rules)'}: ${describeReturn(row)}`,
  })
  // A teammate decided outside the chat: the agent tells the customer, from the shop's rules.
  if (by.userId && queue) {
    await tellCustomer(
      queue,
      row,
      'Accepted. Tell the customer how to send it back, following the shop’s return rules.',
    )
  }
  return row
}

export async function declineReturn(
  db: Db,
  queue: Queue,
  id: string,
  by: { userId: string; name: string },
  note?: string,
) {
  const [row] = await db
    .update(returns)
    .set({
      state: 'declined',
      decidedBy: by.userId,
      decidedAt: new Date(),
      declineNote: note?.trim() || null,
      updatedAt: new Date(),
    })
    .where(and(eq(returns.id, id), eq(returns.state, 'asked')))
    .returning()
  if (!row) throw new ReturnProblem('This return was already decided')
  await logAiActivity(db, {
    conversationId: row.conversationId,
    kind: 'return',
    summary: `${by.name} declined: ${describeReturn(row)}`,
  })
  await tellCustomer(
    queue,
    row,
    `Declined${row.declineNote ? `: ${row.declineNote}` : ''}. Tell the customer kindly, with the reason from the shop's rules, and offer what you can instead.`,
  )
  return row
}

/**
 * The items came back. Stock goes back up (own catalogue here; the store does its own), then the agent settles it:
 * a refund becomes the owner's approval, an exchange its next order.
 */
export async function receiveReturn(db: Db, queue: Queue, id: string, by: { userId: string; name: string }) {
  const [row] = await db
    .update(returns)
    .set({ state: 'received', receivedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(returns.id, id), eq(returns.state, 'accepted')))
    .returning()
  if (!row) throw new ReturnProblem('Only an accepted return can be marked received')
  const ownLines = row.items.filter((i) => i.orderItemId)
  if (ownLines.length) {
    const variants = await db
      .select({ id: orderItems.id, variantId: orderItems.variantId })
      .from(orderItems)
      .where(
        inArray(
          orderItems.id,
          ownLines.map((i) => i.orderItemId as string),
        ),
      )
    for (const v of variants) {
      const qty = ownLines.find((i) => i.orderItemId === v.id)?.quantity ?? 0
      if (!v.variantId || !qty) continue
      // Products from a sheet or store keep their stock there.
      const variantId = v.variantId
      await db.transaction(async (tx) => {
        await stockReason(tx, 'return', `#${row.orderNumber}`)
        await tx
          .update(productVariants)
          .set({ stock: sql`${productVariants.stock} + ${qty}` })
          .where(
            and(
              eq(productVariants.id, variantId),
              sql`exists (select 1 from ${products} where ${products.id} = ${productVariants.productId} and ${products.sourceId} is null)`,
            ),
          )
      })
    }
  }
  if (row.externalReturnId) {
    await storeReceiveReturn(db, row.externalReturnId).catch((err) => {
      if (!(err instanceof ConnectorProblem)) throw err
    })
  }
  await logAiActivity(db, {
    conversationId: row.conversationId,
    kind: 'return',
    summary: `${by.name} got it back: ${describeReturn(row)}`,
  })
  if (row.wants === 'refund') {
    // Money is always the owner's call: the refund waits on its own approval.
    await requestApproval(db, {
      kind: 'refund',
      conversationId: row.conversationId,
      summary: `Refund for return from #${row.orderNumber}: ${formatMoney(row.amount, row.currency)} · ${row.reason.slice(0, 80)}`,
      payload: {
        storeOrderId: row.storeOrderId ? Number(row.storeOrderId) : null,
        orderNumber: row.orderNumber,
        amount: row.amount,
        currency: row.currency,
        reason: row.reason,
        returnId: row.id,
      },
    })
    await tellCustomer(
      queue,
      row,
      'The shop has the item back. Tell the customer the refund is with the team now; don’t say it is done.',
    )
  } else {
    await tellCustomer(
      queue,
      row,
      `The shop has the item back. Now place the ${row.wants === 'replace' ? 'replacement' : 'exchange'} order with place-order and returnId "${row.id}" (the returned items count as paid), after confirming the item and delivery details with the customer.`,
    )
  }
  return row
}

/** An option of the shop's own catalogue (not synced from a store, whose stock lives there), or null. */
async function ownVariant(db: Db, variantId: string | undefined) {
  if (!variantId || !/^[0-9a-f-]{36}$/i.test(variantId)) return null
  const [v] = await db
    .select({ id: productVariants.id })
    .from(productVariants)
    .innerJoin(products, eq(products.id, productVariants.productId))
    .where(and(eq(productVariants.id, variantId), sql`${products.sourceId} is null`))
  return v?.id ?? null
}

/**
 * Accepted exchange: the option they want comes off stock while their item comes back (Wassist's hold), as many as
 * they return, if that many are in stock; otherwise nothing is held and the team sees why.
 */
async function holdExchange(db: Db, row: ReturnRow) {
  if (row.wants !== 'exchange' || !row.exchangeVariantId) return
  const quantity = row.items.reduce((n, i) => n + i.quantity, 0)
  const [held] = await db
    .update(productVariants)
    .set({ stock: sql`${productVariants.stock} - ${quantity}` })
    .where(and(eq(productVariants.id, row.exchangeVariantId), gte(productVariants.stock, quantity)))
    .returning({ id: productVariants.id })
  if (!held) {
    await logAiActivity(db, {
      conversationId: row.conversationId,
      kind: 'return',
      summary: `Couldn’t keep ${row.exchangeFor ?? 'the new size'} aside: not enough in stock`,
    })
    return
  }
  await db.update(returns).set({ heldQuantity: quantity }).where(eq(returns.id, row.id))
  await logAiActivity(db, {
    conversationId: row.conversationId,
    kind: 'return',
    summary: `Kept ${quantity}× ${row.exchangeFor ?? 'the new size'} aside for the exchange`,
  })
}

/** Puts a held option back in stock, once: before the exchange order is placed, or when the return closes. */
export async function releaseHold(db: Db, returnId: string) {
  await db.transaction(async (tx) => {
    const { rows } = await tx.execute<{ variant_id: string | null; quantity: number }>(sql`
      update returns r set held_quantity = 0
      from (select id, held_quantity, exchange_variant_id from returns where id = ${returnId} and held_quantity > 0 for update) old
      where r.id = old.id
      returning old.exchange_variant_id as variant_id, old.held_quantity as quantity`)
    const was = rows[0]
    if (!was?.variant_id || !was.quantity) return
    await tx
      .update(productVariants)
      .set({ stock: sql`${productVariants.stock} + ${was.quantity}` })
      .where(eq(productVariants.id, was.variant_id))
  })
}

/** Closes a return once it's settled: refunded, or its exchange order placed. */
export async function closeReturn(db: Db, id: string, exchangeOrderId?: string) {
  await releaseHold(db, id)
  await db
    .update(returns)
    .set({
      state: 'closed',
      closedAt: new Date(),
      updatedAt: new Date(),
      ...(exchangeOrderId ? { exchangeOrderId } : {}),
    })
    .where(eq(returns.id, id))
}

/** Has the Sales agent pass a teammate's step on to the customer, in its own words (see the worker). */
async function tellCustomer(queue: Queue, row: ReturnRow, update: string) {
  await queue.send(
    QUEUES.returnUpdate,
    { returnId: row.id, question: `The customer's return: ${describeReturn(row)}`, update } satisfies ReturnJob,
    { retryLimit: 2 },
  )
}
