import { zValidator } from '@hono/zod-validator'
import {
  cancelOrder,
  confirmOrder,
  countOrdersByStatus,
  type Db,
  fulfillOrder,
  getOrder,
  listOrders,
  markOrderPaid,
  OrderError,
} from '@omni/db'
import { cancelOrderBody, confirmOrderBody, ORDER_STATUSES, orderActionBody } from '@omni/shared'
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
    zValidator('query', z.object({ status: z.enum(ORDER_STATUSES).optional(), contactId: z.uuid().optional() })),
    async (c) => c.json(await listOrders(db, c.req.valid('query'))),
  )

  app.get('/counts', async (c) => c.json(await countOrdersByStatus(db)))

  app.get('/:id', async (c) => {
    const order = await getOrder(db, c.req.param('id'))
    if (!order) return c.json({ error: 'Order not found' }, 404)
    return c.json(order)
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
    if (order?.conversationId && notify) await queueTeammateMessage({ db, boss }, order.conversationId, notify, userId)
    return { order }
  }

  app.post('/:id/confirm', can('update', 'Order'), zValidator('json', confirmOrderBody), async (c) => {
    const id = c.req.param('id')
    const user = c.get('user')
    const { notify, deliveryFee } = c.req.valid('json')
    const result = await act(id, () => confirmOrder(db, id, user, { deliveryFee }), notify, user.id)
    return 'error' in result ? c.json({ error: result.error }, result.status) : c.json(result.order)
  })

  app.post('/:id/fulfill', can('update', 'Order'), zValidator('json', orderActionBody), async (c) => {
    const id = c.req.param('id')
    const user = c.get('user')
    const result = await act(id, () => fulfillOrder(db, id, user), c.req.valid('json').notify, user.id)
    return 'error' in result ? c.json({ error: result.error }, result.status) : c.json(result.order)
  })

  app.post('/:id/cancel', can('update', 'Order'), zValidator('json', cancelOrderBody), async (c) => {
    const id = c.req.param('id')
    const user = c.get('user')
    const { reason, notify } = c.req.valid('json')
    const result = await act(id, () => cancelOrder(db, id, user, reason), notify, user.id)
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
