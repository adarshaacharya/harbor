import { createTool } from '@mastra/core/tools'
import {
  aiOrderChanges,
  and,
  cancelOrder,
  changeOrder,
  confirmOrder,
  desc,
  eq,
  getAiSettings,
  getDb,
  getPermissions,
  getWorkspace,
  logAiActivity,
  markCustomerConfirmed,
  markDelivered,
  messages,
  notifyTeam,
  type OrderChange,
  type OrderChangePlan,
  OrderError,
  type OrderTrust,
  onCredit,
  orderAccess,
  orderItems,
  orders,
  previewOrderChange,
  requestApproval,
  setPayBy,
  statementToken,
} from '@omni/db'
import { publicUrl } from '@omni/env'
import { formatMoney, phoneProblem } from '@omni/shared'
import { z } from 'zod'
import { judge } from './guardrails/second-opinion.ts'
import { ruleInput } from './rule-input.ts'
import { runOnce } from './run-once.ts'
import { deliveryDoubt } from './tools.ts'

/**
 * The Sales agent moving a customer's own order on: confirming it, cancelling it, or noting that it arrived. When
 * it may is the shop's call (its Orders skill and the "Confirming and cancelling orders" permission); what code
 * keeps is exact: only orders the chat can show are the customer's (orderAccess), the stock check, and no step an order's state doesn't allow.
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

/** An order this chat can show is the customer's, by number, and how it showed it (orderAccess). */
function chatOrder(context: ToolContext, orderNumber: number) {
  return orderAccess(getDb(), {
    conversationId: fromContext(context, 'conversationId'),
    contactId: fromContext(context, 'contactId'),
    orderNumber,
  })
}

/** Said on the team's card when the chat only proved the order by typing its number and phone. */
const claimedNote = (trust: OrderTrust) => (trust === 'claimed' ? ' · opened with its number and phone' : '')

const result = z.object({
  ok: z.boolean(),
  status: z.string().optional(),
  total: z.string().optional(),
  note: z.string(),
})

export const confirmOrderTool = createTool({
  id: 'confirm-order',
  outputValidation: 'warn',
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
    const found = await chatOrder(context, orderNumber)
    if (!found) return { ok: false, note: 'That is not one of this customer’s orders here; a teammate will help.' }
    const { order, trust } = found
    if (order.status !== 'pending') return { ok: false, note: `Order #${orderNumber} is already ${order.status}.` }
    const conversationId = fromContext(context, 'conversationId')
    if ((await getPermissions(db)).orderChanges !== 'auto' || trust === 'claimed') {
      await requestApproval(db, {
        kind: 'order_change',
        conversationId,
        summary: `Confirm order #${orderNumber} (${formatMoney(order.total, order.currency)}) · ${why}${claimedNote(trust)}`,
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
  outputValidation: 'warn',
  description:
    'Cancel one of this customer’s orders when they plainly ask, before it is sent; if they only wonder whether ' +
    'they could, ask them to confirm first. A sent order cannot be cancelled here: hand over. It tells you whether ' +
    'it is cancelled or waiting for the team; never say cancelled unless it says so.',
  inputSchema: z.object({
    orderNumber: z.number().int().min(1),
    reason: z.string().min(2).max(300).describe('Why, in the customer’s words'),
    rule: ruleInput,
  }),
  outputSchema: result,
  execute: runOnce('cancel-order', async ({ orderNumber, reason, rule }, context) => {
    if (isTest(context)) return { ok: true, status: 'test run', note: 'Test run: nothing changed.' }
    const db = getDb()
    const found = await chatOrder(context, orderNumber)
    if (!found) return { ok: false, note: 'That is not one of this customer’s orders here; a teammate will help.' }
    const { order, trust } = found
    if (order.status === 'cancelled') return { ok: false, note: `Order #${orderNumber} is already cancelled.` }
    if (order.status === 'fulfilled') {
      return {
        ok: false,
        note: `Order #${orderNumber} is already sent; hand over so a teammate can help (or start a return).`,
      }
    }
    const conversationId = fromContext(context, 'conversationId')
    // The customer clearly wants this order cancelled: judged from the chat, not taken from the agent's word.
    const sure = await judge(
      {
        instructions: `Has the customer clearly asked to cancel order #${orderNumber}, or said yes when asked to confirm cancelling it?`,
        criteria: {
          true: 'Their latest messages plainly ask to cancel it or confirm cancelling it (in any words or language).',
          false: 'They are only asking about it, are unsure, want to change it instead, or haven’t said which order.',
        },
      },
      { order: orderNumber, chat: await recentChat(conversationId) },
      'order-cancel',
    ).catch(() => false)
    if (!sure) {
      return {
        ok: false,
        status: 'needs the customer’s yes',
        note: `Not cancelled. Ask the customer to confirm they want order #${orderNumber} cancelled.`,
      }
    }
    // A paid order needs its money back, which is always the owner's: it goes to the team either way. So does an
    // order the chat only opened with its number and phone.
    const paid = order.amountPaid > 0
    if ((await getPermissions(db)).orderChanges !== 'auto' || paid || trust === 'claimed') {
      await requestApproval(db, {
        kind: 'order_change',
        conversationId,
        summary: `Cancel order #${orderNumber} (${formatMoney(order.total, order.currency)}${paid ? `, ${formatMoney(order.amountPaid, order.currency)} paid` : ''}) · ${reason}${claimedNote(trust)}`,
        payload: { orderId: order.id, action: 'cancel', reason },
        rule,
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
  }),
})

/** A customer's yes counts for this long after they wrote it. */
const CONFIRM_WITHIN_MS = 60 * 60_000

export const deliveryConfirmedTool = createTool({
  id: 'delivery-confirmed',
  outputValidation: 'warn',
  description:
    'Note that the customer confirmed the delivery details of an order not yet sent (address, phone, that they ' +
    'still want it), right after they say so. Fix anything wrong with change-order first. Their own latest message ' +
    'is kept as the proof, so call it only when that message is their yes. check-orders shows customerConfirmed ' +
    'once they have, so don’t ask twice.',
  inputSchema: z.object({ orderNumber: z.number().int().min(1) }),
  outputSchema: result,
  execute: async ({ orderNumber }, context) => {
    if (isTest(context)) return { ok: true, note: 'Test run: nothing changed.' }
    const db = getDb()
    const order = (await chatOrder(context, orderNumber))?.order
    if (!order) return { ok: false, note: 'That is not one of this customer’s orders here.' }
    // The proof is what the customer wrote, read here: the AI can't put a yes in their mouth.
    const [said] = await db
      .select({ text: messages.content, at: messages.createdAt })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, fromContext(context, 'conversationId')),
          eq(messages.direction, 'inbound'),
          eq(messages.isPrivate, false),
        ),
      )
      .orderBy(desc(messages.createdAt))
      .limit(1)
    if (!said || said.at < order.createdAt || Date.now() - said.at.getTime() > CONFIRM_WITHIN_MS) {
      return { ok: false, note: 'They haven’t said yes in this chat just now: ask them to confirm first.' }
    }
    try {
      await markCustomerConfirmed(db, order.id, said.text)
    } catch (err) {
      if (err instanceof OrderError) return { ok: false, note: err.message }
      throw err
    }
    return { ok: true, status: 'confirmed', note: `Noted: they confirmed order #${orderNumber}.` }
  },
})

export const markDeliveredTool = createTool({
  id: 'mark-delivered',
  outputValidation: 'warn',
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
    const order = (await chatOrder(context, orderNumber))?.order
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

export const payByTool = createTool({
  id: 'pay-by',
  outputValidation: 'warn',
  description:
    'Note the day the customer says they will pay what is still due on an order already on credit ("I\u2019ll pay Friday", ' +
    '"after my salary on the 1st"). Reminders then wait for that day. Only a day they said themselves; never one you ' +
    'suggest. It records a promise, it is not a payment.',
  inputSchema: z.object({
    orderNumber: z.number().int().min(1),
    day: z.iso.date().describe('The day they named, as YYYY-MM-DD (use today\u2019s date to work it out)'),
    quote: z.string().max(300).describe('What the customer said, e.g. "I\u2019ll send it Friday"'),
  }),
  outputSchema: result,
  execute: async ({ orderNumber, day, quote }, context) => {
    if (isTest(context)) return { ok: true, note: 'Test run: nothing changed.' }
    const order = (await chatOrder(context, orderNumber))?.order
    if (!order) return { ok: false, note: 'That is not one of this customer\u2019s orders here.' }
    // Noting a promise is the AI's; giving credit is the shop's. Only an order already on credit: the team set a day,
    // it's part paid, or it was delivered and not paid yet.
    if (!onCredit(order))
      return {
        ok: false,
        note: 'This order isn’t on credit, and only the team can give time to pay. Share the ways to pay now (send-payment-link), or hand it to the team if they ask for time.',
      }
    if (day < new Date(Date.now() - 86_400_000).toISOString().slice(0, 10))
      return { ok: false, note: 'That day has passed; ask which day they mean.' }
    try {
      await setPayBy(getDb(), order.id, day, AGENT, quote)
    } catch (err) {
      if (err instanceof OrderError) return { ok: false, note: err.message }
      throw err
    }
    return { ok: true, note: `Noted: they will pay order #${orderNumber} by ${day}.` }
  },
})

export const statementLinkTool = createTool({
  id: 'statement-link',
  description:
    'Get the link to the page showing everything this customer still owes the shop (orders, what they paid, how to ' +
    'pay), to send when they ask how much they owe or for their account.',
  inputSchema: z.object({}),
  outputSchema: z.object({ ok: z.boolean(), url: z.string().optional() }),
  execute: async (_input, context) => {
    if (isTest(context)) return { ok: true, url: 'https://example.com/statement/test' }
    const token = await statementToken(getDb(), fromContext(context, 'contactId'))
    return token ? { ok: true, url: `${publicUrl}/statement/${token}` } : { ok: false }
  },
})

/** The AI changes an order this many times; the next change goes to the team (a loop, or a customer who can't decide). */
const MAX_AI_CHANGES = 3

/** The last few messages of the chat, oldest first, so the check sees what the AI asked and what the customer said. */
async function recentChat(conversationId: string) {
  const rows = await getDb()
    .select({ from: messages.senderType, text: messages.content })
    .from(messages)
    .where(and(eq(messages.conversationId, conversationId), eq(messages.isPrivate, false)))
    .orderBy(desc(messages.createdAt))
    .limit(4)
  return rows.reverse().map((m) => ({ from: m.from === 'contact' ? 'customer' : 'shop', text: m.text.slice(0, 400) }))
}

const planText = (plan: OrderChangePlan) => plan.changes.join('; ')

export const changeOrderTool = createTool({
  id: 'change-order',
  outputValidation: 'warn',
  description:
    'Change one of this customer’s orders already placed and not yet sent: swap a size or colour, change how many, ' +
    'add or remove items (send the whole new item list), change the address, phone or name, or switch to cash on ' +
    'delivery. When the address changes, send the delivery charge for the new address from the shop’s delivery ' +
    'details. First call it to see what would change, tell the customer exactly that (new items, new total) and ask ' +
    'them to confirm; call it again once they say yes. It tells you whether it changed or is waiting for the team; ' +
    'never say changed unless it says so.',
  inputSchema: z.object({
    orderNumber: z.number().int().min(1),
    items: z
      .array(
        z.object({
          variantId: z.string().describe('variantId from search-products'),
          quantity: z.number().int().min(1).max(99),
        }),
      )
      .min(1)
      .max(20)
      .optional()
      .describe('The whole new item list, only when items change'),
    customerName: z.string().max(200).optional(),
    phone: z.string().max(40).optional(),
    address: z.string().max(300).optional(),
    city: z.string().max(80).optional(),
    paysOnDelivery: z.boolean().optional().describe('true to pay cash on delivery, false to pay first'),
    deliveryFee: z.number().min(0).optional().describe('The charge for the new address, when it changes'),
    deliveryRule: z.string().max(120).optional().describe('Which delivery rule gave that charge'),
    rule: ruleInput,
  }),
  outputSchema: result.extend({ changes: z.array(z.string()).optional() }),
  execute: runOnce('change-order', async (input, context) => {
    if (isTest(context)) return { ok: true, status: 'test run', note: 'Test run: nothing changed.' }
    const db = getDb()
    const found = await chatOrder(context, input.orderNumber)
    if (!found) return { ok: false, note: 'That is not one of this customer’s orders here; a teammate will help.' }
    const { order, trust } = found
    const conversationId = fromContext(context, 'conversationId')
    const { orderNumber, deliveryFee, deliveryRule, rule, ...fields } = input
    const addressChanged =
      (fields.address !== undefined && fields.address !== order.address) ||
      (fields.city !== undefined && fields.city !== order.city)
    if (addressChanged && deliveryFee === undefined)
      return {
        ok: false,
        note: 'The address changes, so work out the delivery charge for the new address from the shop’s delivery details and send it.',
      }
    if (fields.phone) {
      const wrong = phoneProblem(fields.phone, (await getWorkspace(db)).country)
      if (wrong) return { ok: false, note: wrong }
    }
    const change: OrderChange = {
      ...fields,
      ...(deliveryFee !== undefined
        ? { delivery: { fee: deliveryFee, rule: deliveryRule?.trim() || 'From the delivery details' } }
        : {}),
    }
    if (change.delivery) {
      const items =
        change.items ??
        (await db.select().from(orderItems).where(eq(orderItems.orderId, order.id))).flatMap((l) =>
          l.variantId ? [{ variantId: l.variantId, quantity: l.quantity }] : [],
        )
      const doubt = await deliveryDoubt(db, change.delivery, items, [
        change.address ?? order.address ?? undefined,
        change.city ?? order.city ?? undefined,
      ])
      if (doubt) return { ok: false, note: doubt }
    }

    let plan: OrderChangePlan
    try {
      plan = await previewOrderChange(db, order.id, change)
    } catch (err) {
      if (err instanceof OrderError)
        return { ok: false, note: `${err.message}. Tell the customer a teammate will help.` }
      throw err
    }
    if (plan.changes.length === 0) return { ok: false, note: 'Nothing would change.' }
    if ((await aiOrderChanges(db, order.id)) >= MAX_AI_CHANGES)
      return {
        ok: false,
        note: `Order #${orderNumber} has been changed ${MAX_AI_CHANGES} times; hand over so a teammate can help.`,
      }

    // The customer agrees to exactly this change first: judged from the chat, not taken from the agent's word.
    const agreed = await judge(
      {
        instructions: 'Has the customer agreed to exactly this change to their order?',
        criteria: {
          true: 'Their latest message says yes to this change (in any words or language) after seeing it, or asks for exactly this change with nothing left to settle.',
          false: 'They have not seen it yet, said no, want something different or more, or are unsure.',
        },
      },
      { change: plan.changes, chat: await recentChat(conversationId) },
      'order-change',
    ).catch(() => false)
    const money = (n: number) => formatMoney(n, plan.currency)
    const owed = plan.refundOwed
      ? ` ${money(plan.refundOwed)} of what they paid goes back to them (the team does that).`
      : plan.balanceDue
        ? ` ${money(plan.balanceDue)} is still to pay.`
        : ''
    if (!agreed)
      return {
        ok: false,
        status: 'needs the customer’s yes',
        changes: plan.changes,
        total: money(plan.total),
        note: `Not changed yet. Tell the customer exactly this and ask them to confirm: ${planText(plan)}.${owed}`,
      }

    // Money going back is always the owner's, and so is an order only opened with its number and phone; otherwise
    // the shop's "Confirming and cancelling orders" setting.
    if (plan.refundOwed > 0 || trust === 'claimed' || (await getPermissions(db)).orderChanges !== 'auto') {
      await requestApproval(db, {
        kind: 'order_change',
        conversationId,
        summary: `Change order #${orderNumber}: ${planText(plan)}${plan.refundOwed ? ` · refund ${money(plan.refundOwed)}` : ''}${claimedNote(trust)}`,
        payload: { orderId: order.id, action: 'change', change },
        rule,
      })
      return {
        ok: true,
        status: 'waiting for the team',
        changes: plan.changes,
        total: money(plan.total),
        note: 'Sent to the team. Tell the customer a teammate will update the order shortly.',
      }
    }
    try {
      await changeOrder(db, order.id, AGENT, change)
    } catch (err) {
      if (err instanceof OrderError)
        return { ok: false, note: `${err.message}. Tell the customer a teammate will check.` }
      throw err
    }
    await logAiActivity(db, {
      conversationId,
      kind: 'order_changed',
      summary: `Changed order #${orderNumber}: ${planText(plan)}`,
    })
    // A confirmed order may already be packed: the team hears about it.
    if (plan.status === 'confirmed')
      await notifyTeam(db, {
        kind: 'order',
        conversationId,
        orderId: order.id,
        actorType: 'ai',
        body: `Order #${orderNumber} changed after confirming: ${planText(plan)}`,
      })
    return {
      ok: true,
      status: 'changed',
      changes: plan.changes,
      total: money(plan.total),
      note: `Order #${orderNumber} is changed.${owed}`,
    }
  }),
})
