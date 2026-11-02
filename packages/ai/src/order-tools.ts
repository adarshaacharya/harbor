import { createTool } from '@mastra/core/tools'
import {
  and,
  cancelOrder,
  confirmOrder,
  eq,
  getAiSettings,
  getDb,
  getPermissions,
  getWorkspace,
  logAiActivity,
  markDelivered,
  OrderError,
  orders,
  requestApproval,
} from '@omni/db'
import { formatMoney } from '@omni/shared'
import { z } from 'zod'
import { judge } from './guardrails/second-opinion.ts'

/**
 * The Sales agent moving a customer's own order on: confirming it, cancelling it, or noting that it arrived. When
 * it may is the shop's call (its Orders skill and the "Confirming and cancelling orders" permission); what code
 * keeps is exact: only this customer's chat orders, the stock check, and no step an order's state doesn't allow.
 * Marking an order paid is never the AI's.
 */

type ToolContext = { requestContext?: { get(key: string): unknown } }
const fromContext = (context: ToolContext, key: 'conversationId' | 'contactId') => {
  const id = context.requestContext?.get(key)
  if (typeof id !== 'string') throw new Error(`${key} missing from request context`)
  return id
}
const isTest = (context: ToolContext) => context.requestContext?.get('test') === true
const AGENT = { ai: true as const, name: 'the sales agent' }

/** One of this customer's own chat orders, by number. Website orders stay with the team. */
async function ownOrder(context: ToolContext, orderNumber: number) {
  const [order] = await getDb()
    .select()
    .from(orders)
    .where(and(eq(orders.number, orderNumber), eq(orders.contactId, fromContext(context, 'contactId'))))
  return order
}

const result = z.object({
  ok: z.boolean(),
  status: z.string().optional(),
  total: z.string().optional(),
  note: z.string(),
})

export const confirmOrderTool = createTool({
  id: 'confirm-order',
  description:
    'Confirm one of this customer’s pending orders when the shop’s Orders skill says you may (for example a ' +
    'small order). Takes the items off stock. It tells you whether it is confirmed or waiting for the team; ' +
    'never say confirmed unless it says so.',
  inputSchema: z.object({
    orderNumber: z.number().int().min(1),
    why: z.string().min(3).max(300).describe('Which of the shop’s rules lets you confirm it'),
  }),
  outputSchema: result,
  execute: async ({ orderNumber, why }, context) => {
    if (isTest(context)) return { ok: true, status: 'test run', note: 'Test run: nothing changed.' }
    const db = getDb()
    const order = await ownOrder(context, orderNumber)
    if (!order) return { ok: false, note: 'That is not one of this customer’s orders here; a teammate will help.' }
    if (order.status !== 'pending') return { ok: false, note: `Order #${orderNumber} is already ${order.status}.` }
    const conversationId = fromContext(context, 'conversationId')
    if ((await getPermissions(db)).orderChanges !== 'auto') {
      await requestApproval(db, {
        kind: 'order_change',
        conversationId,
        summary: `Confirm order #${orderNumber} (${formatMoney(order.total, order.currency)}) · ${why}`,
        payload: { orderId: order.id, action: 'confirm' },
      })
      return {
        ok: true,
        status: 'waiting for the team',
        total: formatMoney(order.total, order.currency),
        note: 'Sent to the team to confirm. Tell the customer a teammate will confirm it shortly.',
      }
    }
    // A delivery fee the agent picked from the shop's rules gets a second look before it confirms on its own; a
    // fee the check doubts goes to the team instead (no guessing at the words in code).
    if (order.deliveryFeeRule) {
      const delivery = (await getAiSettings(db)).business.delivery ?? ''
      const fits = await judge(
        {
          instructions: 'Is this delivery charge right for this order under the shop’s delivery rules?',
          criteria: {
            true: 'The rules give exactly this charge for this address and order size (0 when they say it is free).',
            false: 'The rules give a different charge, do not cover this address or size, or are unclear.',
          },
        },
        {
          rules: delivery,
          address: [order.address, order.city].filter(Boolean).join(', '),
          orderSubtotal: order.subtotal,
          charge: order.deliveryFee,
          ruleTheAgentUsed: order.deliveryFeeRule,
        },
        'delivery',
      ).catch(() => false)
      if (!fits) {
        await requestApproval(db, {
          kind: 'order_change',
          conversationId,
          summary: `Confirm order #${orderNumber} (${formatMoney(order.total, order.currency)}) · check the delivery charge: ${formatMoney(order.deliveryFee, order.currency)} (${order.deliveryFeeRule})`,
          payload: { orderId: order.id, action: 'confirm' },
        })
        return {
          ok: true,
          status: 'waiting for the team',
          total: formatMoney(order.total, order.currency),
          note: 'Sent to the team to confirm the delivery charge. Tell the customer a teammate will confirm it shortly.',
        }
      }
    }
    try {
      // The shop's usual delivery charge, as a teammate's confirm fills in, unless the order already has one.
      const deliveryFee = order.deliveryFeeRule
        ? order.deliveryFee
        : order.deliveryFee || (await getWorkspace(db)).deliveryFee
      await confirmOrder(db, order.id, AGENT, { deliveryFee })
    } catch (err) {
      // Out of stock and the like: the team sorts it out.
      if (err instanceof OrderError)
        return { ok: false, note: `${err.message}. Tell the customer a teammate will check.` }
      throw err
    }
    await logAiActivity(db, {
      conversationId,
      kind: 'order_changed',
      summary: `Confirmed order #${orderNumber}: ${why}`,
    })
    const [now] = await db.select({ total: orders.total }).from(orders).where(eq(orders.id, order.id))
    return {
      ok: true,
      status: 'confirmed',
      total: formatMoney(now?.total ?? order.total, order.currency),
      note: `Order #${orderNumber} is confirmed.`,
    }
  },
})

export const cancelOrderTool = createTool({
  id: 'cancel-order',
  description:
    'Cancel one of this customer’s orders when they ask, before it is sent. A sent order cannot be cancelled ' +
    'here: hand over. It tells you whether it is cancelled or waiting for the team; never say cancelled unless it says so.',
  inputSchema: z.object({
    orderNumber: z.number().int().min(1),
    reason: z.string().min(2).max(300).describe('Why, in the customer’s words'),
  }),
  outputSchema: result,
  execute: async ({ orderNumber, reason }, context) => {
    if (isTest(context)) return { ok: true, status: 'test run', note: 'Test run: nothing changed.' }
    const db = getDb()
    const order = await ownOrder(context, orderNumber)
    if (!order) return { ok: false, note: 'That is not one of this customer’s orders here; a teammate will help.' }
    if (order.status === 'cancelled') return { ok: false, note: `Order #${orderNumber} is already cancelled.` }
    if (order.status === 'fulfilled') {
      return {
        ok: false,
        note: `Order #${orderNumber} is already sent; hand over so a teammate can help (or start a return).`,
      }
    }
    const conversationId = fromContext(context, 'conversationId')
    // A paid order needs its money back, which is always the owner's: it goes to the team either way.
    const paid = order.amountPaid > 0
    if ((await getPermissions(db)).orderChanges !== 'auto' || paid) {
      await requestApproval(db, {
        kind: 'order_change',
        conversationId,
        summary: `Cancel order #${orderNumber} (${formatMoney(order.total, order.currency)}${paid ? `, ${formatMoney(order.amountPaid, order.currency)} paid` : ''}) · ${reason}`,
        payload: { orderId: order.id, action: 'cancel', reason },
      })
      return {
        ok: true,
        status: 'waiting for the team',
        total: formatMoney(order.total, order.currency),
        note: 'Sent to the team. Tell the customer a teammate will cancel it shortly.',
      }
    }
    try {
      await cancelOrder(db, order.id, AGENT, reason)
    } catch (err) {
      if (err instanceof OrderError)
        return { ok: false, note: `${err.message}. Tell the customer a teammate will check.` }
      throw err
    }
    await logAiActivity(db, {
      conversationId,
      kind: 'order_changed',
      summary: `Cancelled order #${orderNumber}: ${reason}`,
    })
    return {
      ok: true,
      status: 'cancelled',
      total: formatMoney(order.total, order.currency),
      note: `Order #${orderNumber} is cancelled.`,
    }
  },
})

export const markDeliveredTool = createTool({
  id: 'mark-delivered',
  description:
    'Note that the customer got one of their orders, when they say it arrived. Returns then count days from today.',
  inputSchema: z.object({
    orderNumber: z.number().int().min(1),
    quote: z.string().max(300).describe('What the customer said, e.g. "got it, thanks"'),
  }),
  outputSchema: result,
  execute: async ({ orderNumber, quote }, context) => {
    if (isTest(context)) return { ok: true, note: 'Test run: nothing changed.' }
    const db = getDb()
    const order = await ownOrder(context, orderNumber)
    if (!order) return { ok: false, note: 'That is not one of this customer’s orders here.' }
    try {
      await markDelivered(db, order.id, AGENT, quote)
    } catch (err) {
      if (err instanceof OrderError) return { ok: false, note: err.message }
      throw err
    }
    return { ok: true, status: 'delivered', note: `Noted that order #${orderNumber} arrived.` }
  },
})
