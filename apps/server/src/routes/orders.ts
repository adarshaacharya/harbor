import { orderActions } from '@harbor/ai'
import { refreshStoreStock } from '@harbor/connectors'
import {
  and,
  cancelOrder,
  changeOrder,
  confirmOrder,
  conversations,
  countOrdersByStatus,
  type Db,
  eq,
  fulfillOrder,
  getOrder,
  getWorkspace,
  invoiceToken,
  listOrders,
  markDelivered,
  markOrderPaid,
  markReturned,
  type OrderChange,
  OrderError,
  orderItems,
  orderProfit,
  ordersForExport,
  ordersSummary,
  orderTagCounts,
  placeOrder,
  previewOrderChange,
  queryOrders,
  setOrderTags,
  setPayBy,
} from '@harbor/db'
import { publicUrl } from '@harbor/env'
import { PaymentError } from '@harbor/payments'
import { paymentDetailsText, paymentOptions } from '@harbor/payments/service'
import {
  cancelOrderBody,
  confirmOrderBody,
  createOrderBody,
  csvCell,
  fulfillOrderBody,
  ORDER_STATUSES,
  type OrderChangeBody,
  orderChangeBody,
  orderTagsBody,
  parseTableQuery,
  returnOrderBody,
} from '@harbor/shared'
import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import type { PgBoss } from 'pg-boss'
import { z } from 'zod'
import { actionRoute } from '../action-route.ts'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'
import { queueTeammateMessage } from '../outbound.ts'
import { packingPage } from '../packing.ts'

export function orderRoutes({ db, boss }: { db: Db; boss: PgBoss }) {
  const app = new Hono<AuthEnv>()

  app.get(
    '/',
    zValidator(
      'query',
      z.object({
        status: z.enum(ORDER_STATUSES).optional(),
        contactId: z.uuid().optional(),
        number: z.coerce.number().int().positive().optional(),
      }),
    ),
    async (c) => c.json(await listOrders(db, c.req.valid('query'))),
  )

  // The Orders table: one page, filtered, searched and sorted in the database. `q` is the table query as JSON.
  app.get(
    '/table',
    zValidator('query', z.object({ q: z.string().max(4000).optional(), status: z.enum(ORDER_STATUSES).optional() })),
    async (c) => {
      const { q, status } = c.req.valid('query')
      return c.json(await queryOrders(db, parseTableQuery(q), { status }))
    },
  )

  // Orders as CSV for an accountant or a courier: one row each, filtered by status and the day placed (shop time
  // is close enough to UTC days for a spreadsheet; `to` is inclusive).
  app.get(
    '/export.csv',
    can('read', 'Order'),
    zValidator(
      'query',
      z.object({
        status: z.enum(ORDER_STATUSES).optional(),
        from: z.iso.date().optional(),
        to: z.iso.date().optional(),
      }),
    ),
    async (c) => {
      const { status, from, to } = c.req.valid('query')
      const end = to ? new Date(`${to}T00:00:00Z`) : undefined
      end?.setUTCDate(end.getUTCDate() + 1)
      const rows = await ordersForExport(db, {
        status,
        from: from ? new Date(`${from}T00:00:00Z`) : undefined,
        to: end,
      })
      const header = [
        'number',
        'placed_at',
        'status',
        'customer',
        'phone',
        'address',
        'city',
        'items',
        'currency',
        'items_total',
        'discount',
        'discount_code',
        'tax',
        'delivery',
        'total',
        'paid',
        'payment',
        'cash_on_delivery',
        'courier',
        'tracking_number',
      ]
      const lines = rows.map((o) =>
        [
          o.number,
          o.createdAt.toISOString(),
          o.status,
          o.customerName,
          o.phone,
          o.address,
          o.city,
          o.items,
          o.currency,
          o.subtotal,
          o.discount,
          o.discountCode,
          o.tax,
          o.deliveryFee,
          o.total,
          o.amountPaid,
          o.paymentStatus,
          o.paysOnDelivery === null ? '' : o.paysOnDelivery ? 'yes' : 'no',
          o.courier,
          o.trackingNumber,
        ]
          .map(csvCell)
          .join(','),
      )
      c.header('Content-Type', 'text/csv; charset=utf-8')
      c.header('Content-Disposition', `attachment; filename="orders-${new Date().toISOString().slice(0, 10)}.csv"`)
      return c.body(`${[header.join(','), ...lines].join('\n')}\n`)
    },
  )

  app.get('/summary', async (c) => c.json(await ordersSummary(db)))

  // Pick list and packing slips for the picked orders, to print (cancelled ones are left out).
  app.get(
    '/packing',
    can('read', 'Order'),
    zValidator('query', z.object({ ids: z.string().max(40 * 200) })),
    async (c) => {
      const ids = c.req
        .valid('query')
        .ids.split(',')
        .filter((id) => z.uuid().safeParse(id).success)
      const picked = (await listOrders(db, { ids })).filter((o) => o.status !== 'cancelled')
      if (picked.length === 0) return c.json({ error: 'No orders to pack' }, 404)
      picked.sort((a, b) => a.number - b.number)
      return c.html(packingPage((await getWorkspace(db)).name, picked))
    },
  )

  // The order's invoice at a private link, to open, print or send to the customer.
  app.post('/:id/invoice', can('read', 'Order'), async (c) => {
    const token = await invoiceToken(db, c.req.param('id'))
    if (!token) return c.json({ error: 'Order not found' }, 404)
    return c.json({ url: `${publicUrl}/invoice/${token}` })
  })

  app.get('/counts', async (c) => c.json(await countOrdersByStatus(db)))

  // Tags in use, most used first: suggestions when tagging, and the Orders filter.
  app.get('/tags', async (c) => c.json(await orderTagCounts(db)))

  app.get('/:id', async (c) => {
    const order = await getOrder(db, c.req.param('id'))
    if (!order) return c.json({ error: 'Order not found' }, 404)
    return c.json(order)
  })

  app.post('/', can('create', 'Order'), zValidator('json', createOrderBody), async (c) => {
    const user = c.get('user')
    const { confirm, deliveryFee, notify, ...input } = c.req.valid('json')
    if (input.conversationId) {
      const [chat] = await db
        .select({ id: conversations.id })
        .from(conversations)
        .where(and(eq(conversations.id, input.conversationId), eq(conversations.contactId, input.contactId)))
      if (!chat) return c.json({ error: 'That chat belongs to another customer' }, 400)
    }

    let placed: Awaited<ReturnType<typeof placeOrder>>
    try {
      placed = await placeOrder(db, { ...input, createdBy: 'user', actorUserId: user.id, replacePending: false })
    } catch (err) {
      if (err instanceof OrderError) return c.json({ error: err.message }, 409)
      throw err
    }
    if (confirm) {
      try {
        await confirmOrder(db, placed.id, user, { deliveryFee })
      } catch (err) {
        if (!(err instanceof OrderError)) throw err
        // Stock can change between placing and confirming; the order stays, awaiting approval.
        return c.json({ error: `Order #${placed.number} was saved but not confirmed: ${err.message}` }, 409)
      }
    }
    if (input.conversationId && notify)
      await queueTeammateMessage({ db, boss }, input.conversationId, notify, user.id, { pauseAi: false })
    return c.json(await getOrder(db, placed.id), 201)
  })

  // A teammate sends the customer the payment link in their chat.
  // Sends every way to pay the order (online link, QR codes, bank and wallet details) in the chat.
  app.post('/:id/payment-link', can('update', 'Order'), async (c) => {
    const user = c.get('user')
    try {
      const options = await paymentOptions(db, c.req.param('id'))
      const order = await getOrder(db, c.req.param('id'))
      if (order?.conversationId) {
        await queueTeammateMessage({ db, boss }, order.conversationId, paymentDetailsText(options), user.id, {
          images: options.methods.flatMap((m) => (m.qrImage ? [m.qrImage] : [])),
          pauseAi: false,
        })
      }
      return c.json({ url: options.link?.url ?? null, sent: Boolean(order?.conversationId) })
    } catch (err) {
      if (err instanceof PaymentError) return c.json({ error: err.message }, 409)
      throw err
    }
  })

  /** Runs a status change, then sends the teammate's message to the customer if they wrote one. */
  async function act(
    id: string,
    change: () => Promise<string | undefined>,
    notify: string | undefined,
    userId: string,
  ) {
    try {
      if (!(await change())) return { error: 'Order not found', status: 404 as const }
    } catch (err) {
      if (err instanceof OrderError) return { error: err.message, status: 409 as const }
      throw err
    }
    const order = await getOrder(db, id)
    if (order?.conversationId && notify)
      await queueTeammateMessage({ db, boss }, order.conversationId, notify, userId, { pauseAi: false })
    return { order }
  }

  app.post('/:id/confirm', can('update', 'Order'), zValidator('json', confirmOrderBody), async (c) => {
    const id = c.req.param('id')
    const user = c.get('user')
    const { notify, deliveryFee } = c.req.valid('json')
    // Stock from the shop's store as it is now, so confirming can't oversell.
    const items = await db
      .select({ variantId: orderItems.variantId })
      .from(orderItems)
      .where(eq(orderItems.orderId, id))
    await refreshStoreStock(
      db,
      items.flatMap((i) => (i.variantId ? [i.variantId] : [])),
    )
    const result = await act(id, () => confirmOrder(db, id, user, { deliveryFee }), notify, user.id)
    return 'error' in result ? c.json({ error: result.error }, result.status) : c.json(result.order)
  })

  // What the order made after what its items cost: the shop's money, so only for those who see it.
  app.get('/:id/profit', can('read', 'Money'), async (c) => {
    const profit = await orderProfit(db, c.req.param('id'))
    return profit ? c.json(profit) : c.json({ error: 'Order not found' }, 404)
  })

  app.post('/:id/fulfill', can('update', 'Order'), zValidator('json', fulfillOrderBody), async (c) => {
    const id = c.req.param('id')
    const user = c.get('user')
    const { notify, ...tracking } = c.req.valid('json')
    const result = await act(id, () => fulfillOrder(db, id, user, tracking), notify, user.id)
    return 'error' in result ? c.json({ error: result.error }, result.status) : c.json(result.order)
  })

  // Adds or changes the courier, tracking number and link, e.g. once the courier gives them. Same as asking the
  // Assistant to (set-tracking).
  app.put(
    '/:id/tracking',
    ...actionRoute<{ orderId: string }>(orderActions.setTracking, {
      input: async (c) => ({ ...(await c.req.json().catch(() => ({}))), order: c.req.param('id') }),
      reply: async (c, { orderId }) => {
        const [order] = await listOrders(db, { ids: [orderId] })
        return order ? c.json(order) : c.json({ error: 'Order not found' }, 404)
      },
    }),
  )

  // Sold on credit: the day the customer said they'd pay by (null takes it off). Past it and unpaid, it's overdue.
  app.put(
    '/:id/pay-by',
    can('update', 'Order'),
    zValidator('json', z.object({ payBy: z.iso.date().nullable() })),
    async (c) => {
      const id = c.req.param('id')
      const user = c.get('user')
      try {
        const updated = await setPayBy(db, id, c.req.valid('json').payBy, { id: user.id, name: user.name })
        if (!updated) return c.json({ error: 'Order not found' }, 404)
      } catch (err) {
        if (err instanceof OrderError) return c.json({ error: err.message }, 409)
        throw err
      }
      const [order] = await listOrders(db, { ids: [id] })
      return c.json(order)
    },
  )

  app.put('/:id/tags', can('update', 'Order'), zValidator('json', orderTagsBody), async (c) => {
    const id = c.req.param('id')
    try {
      await setOrderTags(db, id, c.req.valid('json').tags)
    } catch (err) {
      if (err instanceof OrderError) return c.json({ error: err.message }, 404)
      throw err
    }
    return c.json(await getOrder(db, id))
  })

  // A teammate edits an order not yet sent: what would change first (nothing saved), then the change itself.
  const asChange = ({ deliveryFee, ...fields }: OrderChangeBody): OrderChange => ({
    ...fields,
    ...(deliveryFee !== undefined ? { delivery: { fee: deliveryFee, rule: null } } : {}),
  })
  app.post('/:id/change/preview', can('update', 'Order'), zValidator('json', orderChangeBody), async (c) => {
    try {
      return c.json(await previewOrderChange(db, c.req.param('id'), asChange(c.req.valid('json'))))
    } catch (err) {
      if (err instanceof OrderError) return c.json({ error: err.message }, 409)
      throw err
    }
  })
  app.post('/:id/change', can('update', 'Order'), zValidator('json', orderChangeBody), async (c) => {
    const id = c.req.param('id')
    try {
      await changeOrder(db, id, c.get('user'), asChange(c.req.valid('json')))
    } catch (err) {
      if (err instanceof OrderError) return c.json({ error: err.message }, 409)
      throw err
    }
    return c.json(await getOrder(db, id))
  })

  app.post('/:id/cancel', can('update', 'Order'), zValidator('json', cancelOrderBody), async (c) => {
    const id = c.req.param('id')
    const user = c.get('user')
    const { reason, notify } = c.req.valid('json')
    const result = await act(id, () => cancelOrder(db, id, user, reason), notify, user.id)
    return 'error' in result ? c.json({ error: result.error }, result.status) : c.json(result.order)
  })

  // What happened to a sent order, for couriers without tracking (the tracked ones are marked by the worker).
  app.post('/:id/delivered', can('update', 'Order'), async (c) => {
    const id = c.req.param('id')
    const user = c.get('user')
    const result = await act(id, () => markDelivered(db, id, user), undefined, user.id)
    return 'error' in result ? c.json({ error: result.error }, result.status) : c.json(result.order)
  })

  app.post('/:id/returned', can('update', 'Order'), zValidator('json', returnOrderBody), async (c) => {
    const id = c.req.param('id')
    const user = c.get('user')
    const { reason } = c.req.valid('json')
    const result = await act(id, () => markReturned(db, id, user, reason), undefined, user.id)
    return 'error' in result ? c.json({ error: result.error }, result.status) : c.json(result.order)
  })

  app.post('/:id/paid', can('update', 'Order'), async (c) => {
    const id = c.req.param('id')
    const user = c.get('user')
    const result = await act(id, () => markOrderPaid(db, id, user), undefined, user.id)
    return 'error' in result ? c.json({ error: result.error }, result.status) : c.json(result.order)
  })

  return app
}
