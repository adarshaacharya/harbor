import { eq, getDb, OrderError, orders, setOrderTracking } from '@harbor/db'
import { trackingBody } from '@harbor/shared'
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

/** Order changes made the same way from the Orders page's buttons or by asking the Assistant. */
export const orderActions = { setTracking }
