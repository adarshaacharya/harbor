import { orderActions } from '@harbor/ai'
import {
  and,
  changeOrder,
  confirmOrder,
  conversations,
  countOrdersByStatus,
  type Db,
  eq,
  getOrder,
  getWorkspace,
  invoiceToken,
  listOrders,
  type OrderChange,
  OrderError,
  orderProfit,
  orders,
  ordersForExport,
  ordersSummary,
  orderTagCounts,
  placeOrder,
  previewOrderChange,
  queryOrders,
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

  /**
   * An order's next step from its buttons, run by the same update-order action the Assistant uses (confirming
   * refreshes stock from the shop's store first), then the teammate's message to the customer if they wrote one.
   */
  type Step = 'confirm' | 'ship' | 'delivered' | 'returned' | 'cancel' | 'mark-paid'
  const STEP_BODY: Record<Step, z.ZodType<object>> = {
    confirm: confirmOrderBody,
    ship: fulfillOrderBody,
    delivered: z.object({}),
    returned: returnOrderBody,
    cancel: cancelOrderBody,
    'mark-paid': z.object({}),
  }
  const step = (action: Step) =>
    actionRoute<{ orderId: string }>(orderActions.updateOrder, {
      input: async (c) => {
        const body = STEP_BODY[action].safeParse(await c.req.json().catch(() => ({})))
        if (!body.success) return c.json({ error: body.error.issues[0]?.message ?? 'Check what you entered' }, 400)
        const number = await orderNumber(c.req.param('id') ?? '')
        if (!number) return c.json({ error: 'Order not found' }, 404)
        return { ...body.data, orderNumber: number, action }
      },
      reply: async (c, { orderId }) => {
        const order = await getOrder(db, orderId)
        const { notify } = await c.req.json<{ notify?: string }>().catch(() => ({ notify: undefined }))
        if (order?.conversationId && notify?.trim())
          await queueTeammateMessage({ db, boss }, order.conversationId, notify.trim(), c.get('user').id, {
            pauseAi: false,
          })
        return c.json(order)
      },
    })
  const orderNumber = async (id: string) => {
    if (!z.uuid().safeParse(id).success) return undefined
    const [row] = await db.select({ number: orders.number }).from(orders).where(eq(orders.id, id))
    return row?.number
  }

  app.post('/:id/confirm', ...step('confirm'))

  // What the order made after what its items cost: the shop's money, so only for those who see it.
  app.get('/:id/profit', can('read', 'Money'), async (c) => {
    const profit = await orderProfit(db, c.req.param('id'))
    return profit ? c.json(profit) : c.json({ error: 'Order not found' }, 404)
  })

  app.post('/:id/fulfill', ...step('ship'))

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
  // Same as asking the Assistant to (set-pay-by).
  app.put(
    '/:id/pay-by',
    ...actionRoute<{ orderId: string }>(orderActions.setPayDay, {
      input: async (c) => ({ ...(await c.req.json().catch(() => ({}))), order: c.req.param('id') }),
      reply: async (c, { orderId }) => c.json((await listOrders(db, { ids: [orderId] }))[0]),
    }),
  )

  app.put(
    '/:id/tags',
    ...actionRoute<{ orderId: string }>(orderActions.setTags, {
      input: async (c) => ({ ...(await c.req.json().catch(() => ({}))), order: c.req.param('id') }),
      reply: async (c, { orderId }) => c.json(await getOrder(db, orderId)),
    }),
  )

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

  app.post('/:id/cancel', ...step('cancel'))

  // What happened to a sent order, for couriers without tracking (the tracked ones are marked by the worker).
  app.post('/:id/delivered', ...step('delivered'))
  app.post('/:id/returned', ...step('returned'))
  app.post('/:id/paid', ...step('mark-paid'))

  return app
}
