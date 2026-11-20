import { zValidator } from '@hono/zod-validator'
import { refreshStoreStock } from '@omni/connectors'
import {
  and,
  cancelOrder,
  confirmOrder,
  conversations,
  countOrdersByStatus,
  type Db,
  eq,
  fulfillOrder,
  getOrder,
  listOrders,
  markDelivered,
  markOrderPaid,
  markReturned,
  OrderError,
  orderItems,
  ordersSummary,
  placeOrder,
  queryOrders,
  setOrderTracking,
} from '@omni/db'
import { PaymentError } from '@omni/payments'
import { paymentDetailsText, paymentOptions } from '@omni/payments/service'
import {
  cancelOrderBody,
  confirmOrderBody,
  createOrderBody,
  fulfillOrderBody,
  ORDER_STATUSES,
  parseTableQuery,
  returnOrderBody,
  trackingBody,
} from '@omni/shared'
import { Hono } from 'hono'
import type { PgBoss } from 'pg-boss'
import { z } from 'zod'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'
import { queueTeammateMessage } from '../outbound.ts'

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

  app.get('/summary', async (c) => c.json(await ordersSummary(db)))

  app.get('/counts', async (c) => c.json(await countOrdersByStatus(db)))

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

  app.post('/:id/fulfill', can('update', 'Order'), zValidator('json', fulfillOrderBody), async (c) => {
    const id = c.req.param('id')
    const user = c.get('user')
    const { notify, ...tracking } = c.req.valid('json')
    const result = await act(id, () => fulfillOrder(db, id, user, tracking), notify, user.id)
    return 'error' in result ? c.json({ error: result.error }, result.status) : c.json(result.order)
  })

  // Adds or changes the courier, tracking number and link, e.g. once the courier gives them.
  app.put('/:id/tracking', can('update', 'Order'), zValidator('json', trackingBody), async (c) => {
    const id = c.req.param('id')
    try {
      await setOrderTracking(db, id, c.get('user'), c.req.valid('json'))
    } catch (err) {
      if (err instanceof OrderError) return c.json({ error: err.message }, 404)
      throw err
    }
    const [order] = await listOrders(db, { ids: [id] })
    return order ? c.json(order) : c.json({ error: 'Order not found' }, 404)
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
