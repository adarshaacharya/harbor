import { refreshStoreStock } from '@harbor/connectors'
import {
  cancelOrder,
  confirmOrder,
  eq,
  fulfillOrder,
  getDb,
  markDelivered,
  markOrderPaid,
  markReturned,
  OrderError,
  orderItems,
  orders,
  setOrderTags,
  setOrderTracking,
  setPayBy,
} from '@harbor/db'
import { type AskRisk, formatMoney, orderTagsBody, trackingBody } from '@harbor/shared'
import { z } from 'zod'
import { type ChangeCheck, changeTool } from '../change-tool.ts'

type Ctx = { requestContext?: { get(key: string): unknown } }
const who = (c: Ctx) => ({
  id: String(c.requestContext?.get('userId') ?? ''),
  name: String(c.requestContext?.get('userName') ?? 'A teammate'),
})

/** The order number the owner says ("#1024"); the Orders page's button sends the order's id instead. */
const orderRef = z.union([z.number().int().positive(), z.uuid()]).describe('The order number, e.g. 1024')

async function orderOf(ref: number | string) {
  const [order] = await getDb()
    .select()
    .from(orders)
    .where(typeof ref === 'number' ? eq(orders.number, ref) : eq(orders.id, ref))
  return order
}

const trackingInput = trackingBody.extend({ order: orderRef })
type TrackingInput = z.infer<typeof trackingInput>
const clean = (value: string | null | undefined) => value?.trim() || undefined

async function checkTracking(input: TrackingInput): Promise<ChangeCheck> {
  const order = await orderOf(input.order)
  if (!order) return { error: `No order ${typeof input.order === 'number' ? `#${input.order}` : 'like that'}` }
  const row = (name: string, from: string | null, to: string | undefined) =>
    (clean(from) ?? '') === (to ?? '') ? [] : [{ name, from: clean(from) ?? '—', to: to ?? '—' }]
  const rows = [
    ...row('Courier', order.courier, clean(input.courier)),
    ...row('Tracking number', order.trackingNumber, clean(input.trackingNumber)),
    ...row('Tracking link', order.trackingUrl, clean(input.trackingUrl)),
  ]
  return {
    card: {
      title: `Change tracking on order #${order.number}?`,
      link: `/orders?order=${order.number}`,
      rows,
      ...(rows.length ? {} : { notes: ['It already has this tracking.'] }),
      undo: 'no',
    },
  }
}

/** Courier, tracking number and link on an order, e.g. once the courier gives them. Same as the order's Tracking button. */
const setTracking = changeTool({
  id: 'set-tracking',
  page: '/orders',
  permission: ['update', 'Order'],
  refused: 'You do not have permission to change orders',
  description:
    'Add, change or clear the courier, tracking number and tracking link on an order (a blank clears that field).',
  inputSchema: trackingInput,
  check: checkTracking,
  execute: async ({ order: ref, ...tracking }, context) => {
    const order = await orderOf(ref)
    if (!order) return { ok: false as const, error: 'No such order' }
    try {
      await setOrderTracking(getDb(), order.id, who(context), tracking)
    } catch (err) {
      if (err instanceof OrderError) return { ok: false as const, error: err.message }
      throw err
    }
    return {
      ok: true as const,
      orderId: order.id,
      done: `Tracking on order #${order.number} saved.`,
      link: `/orders?order=${order.number}`,
    }
  },
})

const ORDER_STEPS = ['confirm', 'ship', 'delivered', 'returned', 'cancel', 'mark-paid'] as const
type OrderStep = (typeof ORDER_STEPS)[number]
const DONE: Record<OrderStep, string> = {
  confirm: 'confirmed',
  ship: 'marked sent',
  delivered: 'marked delivered',
  returned: 'marked returned',
  cancel: 'cancelled',
  'mark-paid': 'marked paid',
}

const updateOrderInput = z.object({
  orderNumber: z.number().int(),
  action: z.enum(ORDER_STEPS),
  reason: z.string().trim().max(300).optional().describe('Only for cancel or returned'),
  deliveryFee: z.number().min(0).optional().describe('Only for confirm; the order’s own fee when left out'),
  ...trackingBody.partial().shape,
})

/**
 * An order's next step: confirm (stock comes off), mark it sent (with its tracking, if known), delivered, returned
 * (stock is not put back), cancelled (stock goes back) or paid. The same as the buttons on the order.
 */
const updateOrder = changeTool({
  id: 'update-order',
  page: '/orders',
  permission: ['update', 'Order'],
  refused: 'You do not have permission to change orders',
  description:
    'Confirm a pending order (takes stock off), mark it sent (ship, with tracking if known), delivered, returned ' +
    '(came back undelivered), cancel it (stock goes back), or mark it paid.',
  inputSchema: updateOrderInput,
  check: async ({ orderNumber, action, deliveryFee, reason, courier, trackingNumber }) => {
    const order = await orderOf(orderNumber)
    if (!order) return { error: `No order #${orderNumber}` }
    const money = (n: number) => formatMoney(n, order.currency)
    const fee = deliveryFee ?? order.deliveryFee
    const why = reason ? [`Reason: ${reason}`] : []
    const card = {
      confirm: {
        title: `Confirm order #${orderNumber}?`,
        notes: [`${money(order.subtotal)} + ${money(fee)} delivery. Its items come off stock.`],
      },
      ship: {
        title: `Mark order #${orderNumber} as sent?`,
        notes: [courier || trackingNumber ? [courier, trackingNumber].filter(Boolean).join(' · ') : ''].filter(Boolean),
      },
      delivered: { title: `Mark order #${orderNumber} delivered?` },
      returned: { title: `Mark order #${orderNumber} returned?`, notes: [...why, 'Its stock isn’t put back.'] },
      cancel: { title: `Cancel order #${orderNumber}?`, notes: [...why, 'Any stock it took goes back.'] },
      'mark-paid': { title: `Mark order #${orderNumber} paid?`, notes: [money(order.total)] },
    }[action]
    // Marking paid moves money on the books: high, and no Undo; the rest change one order and can be reversed by hand.
    const risk: AskRisk = action === 'mark-paid' ? 'high' : 'medium'
    return { card: { ...card, link: `/orders?order=${orderNumber}`, risk, undo: 'no' as const } }
  },
  execute: async ({ orderNumber, action, deliveryFee, reason, ...tracking }, context) => {
    const order = await orderOf(orderNumber)
    if (!order) return { ok: false as const, error: `No order #${orderNumber}` }
    const db = getDb()
    const u = who(context)
    try {
      let changed: unknown
      if (action === 'confirm') {
        // Stock from the shop's store as it is now, so confirming can't oversell.
        const items = await db
          .select({ variantId: orderItems.variantId })
          .from(orderItems)
          .where(eq(orderItems.orderId, order.id))
        await refreshStoreStock(
          db,
          items.flatMap((i) => (i.variantId ? [i.variantId] : [])),
        )
        changed = await confirmOrder(db, order.id, u, { deliveryFee })
      } else if (action === 'ship') changed = await fulfillOrder(db, order.id, u, tracking)
      else if (action === 'delivered') changed = await markDelivered(db, order.id, u)
      else if (action === 'returned') changed = await markReturned(db, order.id, u, reason)
      else if (action === 'cancel') changed = await cancelOrder(db, order.id, u, reason)
      else changed = await markOrderPaid(db, order.id, u)
      if (!changed) return { ok: false as const, error: `No order #${orderNumber}` }
    } catch (err) {
      if (err instanceof OrderError) return { ok: false as const, error: err.message }
      throw err
    }
    return {
      ok: true as const,
      orderId: order.id,
      done: `Order #${orderNumber} ${DONE[action]}.`,
      link: `/orders?order=${orderNumber}`,
    }
  },
})

/** The order's tags (e.g. "gift", "wholesale"), replacing the ones it has. */
const setTags = changeTool({
  id: 'set-order-tags',
  page: '/orders',
  permission: ['update', 'Order'],
  refused: 'You do not have permission to change orders',
  description: 'Set an order’s tags, e.g. gift or wholesale. Give the whole list: it replaces the tags it has.',
  inputSchema: orderTagsBody.extend({ order: orderRef }),
  check: async ({ order: ref, tags }) => {
    const order = await orderOf(ref)
    if (!order) return { error: `No order ${typeof ref === 'number' ? `#${ref}` : 'like that'}` }
    const list = (t: string[]) => (t.length ? t.join(', ') : '—')
    return {
      card: {
        title: `Change tags on order #${order.number}?`,
        link: `/orders?order=${order.number}`,
        rows: [{ name: 'Tags', from: list(order.tags ?? []), to: list(tags) }],
        undo: 'no',
      },
    }
  },
  execute: async ({ order: ref, tags }) => {
    const order = await orderOf(ref)
    if (!order) return { ok: false as const, error: 'No such order' }
    try {
      await setOrderTags(getDb(), order.id, tags)
    } catch (err) {
      if (err instanceof OrderError) return { ok: false as const, error: err.message }
      throw err
    }
    return { ok: true as const, orderId: order.id, done: `Tags on order #${order.number} saved.` }
  },
})

/** The day the customer said they'd pay by (sold on credit); past it and unpaid, the order is overdue. */
const setPayDay = changeTool({
  id: 'set-pay-by',
  page: '/orders',
  permission: ['update', 'Order'],
  refused: 'You do not have permission to change orders',
  description:
    'Set the day a customer said they’ll pay an order by (sold on credit), or clear it with null. Past it and ' +
    'unpaid, the order shows as overdue and the shop’s payment reminders start.',
  inputSchema: z.object({ order: orderRef, payBy: z.iso.date().nullable().describe('YYYY-MM-DD, or null to clear') }),
  check: async ({ order: ref, payBy }) => {
    const order = await orderOf(ref)
    if (!order) return { error: `No order ${typeof ref === 'number' ? `#${ref}` : 'like that'}` }
    if (order.paymentStatus === 'paid') return { error: `Order #${order.number} is already paid` }
    return {
      card: {
        title: `Change the pay-by day on order #${order.number}?`,
        link: `/orders?order=${order.number}`,
        rows: [{ name: 'Pay by', from: order.payBy ?? '—', to: payBy ?? '—' }],
        undo: 'no',
      },
    }
  },
  execute: async ({ order: ref, payBy }, context) => {
    const order = await orderOf(ref)
    if (!order) return { ok: false as const, error: 'No such order' }
    try {
      if (!(await setPayBy(getDb(), order.id, payBy, who(context))))
        return { ok: false as const, error: 'No such order' }
    } catch (err) {
      if (err instanceof OrderError) return { ok: false as const, error: err.message }
      throw err
    }
    return {
      ok: true as const,
      orderId: order.id,
      done: payBy ? `Order #${order.number} is due by ${payBy}.` : `Pay-by day on order #${order.number} cleared.`,
    }
  },
})

/** Order changes made the same way from the Orders page's buttons or by asking the Assistant. */
export const orderActions = { updateOrder, setTracking, setTags, setPayDay }
