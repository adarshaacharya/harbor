import { ConnectorProblem, storeRefund } from '@omni/connectors'
import {
  aiToolCalls,
  aiTools,
  and,
  approvals,
  cancelOrder,
  changeOrder,
  confirmOrder,
  conversations,
  type Db,
  decryptSecret,
  eq,
  getCustomerProfile,
  getOrder,
  getWorkspace,
  logAiActivity,
  markOrderPaid,
  messages,
  type OrderChange,
  OrderError,
  ownerQuestions,
  type Queue,
  sendAiMessage,
} from '@omni/db'
import { PaymentError } from '@omni/payments'
import { paymentDetailsText, paymentOptions, thankCustomer } from '@omni/payments/service'
import { formatMoney, type OwnerAnswerJob, type ProductCard, QUEUES } from '@omni/shared'
import { callTool } from './custom-tools.ts'
import { recordFeedback } from './feedback.ts'
import { acceptReturn, closeReturn, declineReturn, ReturnProblem } from './returns.ts'

export class ApprovalError extends Error {}

const note = (db: Db, conversationId: string, userId: string, content: string) =>
  db.insert(messages).values({
    conversationId,
    direction: 'outbound',
    senderType: 'user',
    senderUserId: userId,
    isPrivate: true,
    content,
    status: 'sent',
  })

/**
 * A teammate's decision on something the AI held for approval (from the app or a Telegram button). Approving
 * sends the draft (edited if they changed it), sends the payment link, or runs the custom action and has the
 * AI tell the customer how it went. Returns what happened, for a toast.
 */
export async function decideApproval(
  db: Db,
  queue: Queue,
  approvalId: string,
  teammate: { id: string; name: string },
  decision: { approve: boolean; text?: string },
) {
  const [item] = await db
    .update(approvals)
    .set({ status: decision.approve ? 'approved' : 'rejected', decidedByUserId: teammate.id, decidedAt: new Date() })
    .where(and(eq(approvals.id, approvalId), eq(approvals.status, 'pending')))
    .returning()
  if (!item) throw new ApprovalError('Someone already decided this one')
  const draft = item.kind === 'reply' || item.kind === 'nudge'
  const edited = Boolean(
    draft && decision.approve && decision.text?.trim() && decision.text.trim() !== (item.text ?? '').trim(),
  )
  // The decision as feedback on the AI run that proposed it: approved 1, edited before sending 0.5, declined 0.
  await recordFeedback({
    traceId: item.aiTraceId,
    type: draft ? 'draft' : 'approval',
    value: !decision.approve ? 0 : edited ? 0.5 : 1,
    comment: `${item.kind}: ${!decision.approve ? 'declined' : edited ? 'edited, then sent' : 'approved'}`,
  })
  if (draft) {
    await logAiActivity(db, {
      conversationId: item.conversationId,
      kind: !decision.approve ? 'draft_rejected' : edited ? 'draft_edited' : 'draft_approved',
      summary: item.text ?? item.summary,
      data: edited ? { sentText: decision.text?.trim() } : {},
    })
  }
  if (!decision.approve) {
    // A declined return: the agent tells the customer, with the teammate's reason if they gave one.
    if (item.kind === 'return') {
      await declineReturn(
        db,
        queue,
        String(item.payload.returnId),
        { userId: teammate.id, name: teammate.name },
        decision.text,
      )
      return 'Declined'
    }
    if (item.kind === 'payment_check') {
      await note(
        db,
        item.conversationId,
        teammate.id,
        `${teammate.name} said the money did not arrive: ${item.summary}`,
      )
    } else if (item.kind === 'custom_action' || item.kind === 'payment_link' || item.kind === 'order_change') {
      await note(db, item.conversationId, teammate.id, `${teammate.name} declined: ${item.summary}`)
    }
    return 'Discarded'
  }

  if (item.kind === 'reply' || item.kind === 'nudge') {
    await sendAiMessage(db, queue, {
      conversationId: item.conversationId,
      // Same id as the AI's memory gave the draft; the next memory sync stores the text actually sent.
      id: typeof item.payload.memoryMessageId === 'string' ? item.payload.memoryMessageId : undefined,
      text: decision.text?.trim() || item.text || '',
      photos: item.photos,
      cards: item.payload.cards as Record<string, ProductCard> | undefined,
      traceId: item.aiTraceId,
    })
    return 'Sent'
  }

  // The agent asked to confirm or cancel a customer's order: done as the teammate who approved it.
  if (item.kind === 'order_change') {
    const p = item.payload as {
      orderId: string
      action: 'confirm' | 'cancel' | 'change'
      reason?: string
      change?: OrderChange
    }
    try {
      const order = await getOrder(db, p.orderId)
      if (!order) throw new ApprovalError('That order is gone')
      // A change is checked again against stock and prices now: things move while a card waits.
      if (p.action === 'change' && p.change) {
        const plan = await changeOrder(db, p.orderId, teammate, p.change)
        const money = (n: number) => formatMoney(n, plan.currency)
        await sendAiMessage(db, queue, {
          conversationId: item.conversationId,
          text: `Your order #${plan.number} is updated: ${plan.changes.join('; ')}.${
            plan.refundOwed
              ? ` ${money(plan.refundOwed)} will come back to you; a teammate will send it.`
              : plan.balanceDue
                ? ` ${money(plan.balanceDue)} is still to pay.`
                : ''
          }`,
        })
        return plan.refundOwed ? `Order changed; send back ${money(plan.refundOwed)}` : 'Order changed'
      }
      if (p.action === 'confirm') {
        const deliveryFee = order.deliveryFeeRule
          ? order.deliveryFee
          : order.deliveryFee || (await getWorkspace(db)).deliveryFee
        await confirmOrder(db, p.orderId, teammate, { deliveryFee })
      } else await cancelOrder(db, p.orderId, teammate, p.reason)
      await sendAiMessage(db, queue, {
        conversationId: item.conversationId,
        text:
          p.action === 'confirm'
            ? `Your order #${order.number} is confirmed. Thank you!`
            : `Your order #${order.number} is cancelled.${order.amountPaid > 0 ? ' A teammate will sort out your money and let you know.' : ''}`,
      })
      return p.action === 'confirm' ? 'Order confirmed' : 'Order cancelled'
    } catch (err) {
      if (err instanceof OrderError) throw new ApprovalError(err.message)
      throw err
    }
  }

  if (item.kind === 'return') {
    try {
      await acceptReturn(db, queue, String(item.payload.returnId), { userId: teammate.id, name: teammate.name })
    } catch (err) {
      if (err instanceof ReturnProblem) throw new ApprovalError(err.message)
      throw err
    }
    return 'Accepted'
  }

  // A refund the AI asked for: the store records it, through the payment gateway when it can. A chat order with
  // no store behind it is paid back by the team.
  if (item.kind === 'refund') {
    const p = item.payload as {
      storeOrderId: number | null
      orderNumber: number
      amount: number
      currency: string
      reason: string
      returnId?: string
    }
    try {
      const done = p.storeOrderId
        ? await storeRefund(db, { storeOrderId: p.storeOrderId, amount: p.amount, reason: p.reason, key: item.id })
        : { via: 'recorded' as const }
      if (p.returnId) await closeReturn(db, p.returnId)
      const money = formatMoney(p.amount, p.currency || 'USD')
      await sendAiMessage(db, queue, {
        conversationId: item.conversationId,
        text:
          done.via === 'gateway'
            ? `Your refund of ${money} for order #${p.orderNumber} is approved. It goes back the way you paid; banks can take a few days to show it.`
            : `Your refund of ${money} for order #${p.orderNumber} is approved. A teammate will send the money back and let you know.`,
      })
      return done.via === 'gateway' ? 'Refunded through the store' : 'Refund recorded; send the money yourself'
    } catch (err) {
      if (err instanceof ConnectorProblem) throw new ApprovalError(err.message)
      throw err
    }
  }

  if (item.kind === 'payment_link') {
    try {
      const options = await paymentOptions(db, String(item.payload.orderId))
      await sendAiMessage(db, queue, {
        conversationId: item.conversationId,
        text: paymentDetailsText(options),
        photos: options.methods.flatMap((m) => (m.qrImage ? [m.qrImage] : [])),
      })
      return 'Payment details sent'
    } catch (err) {
      if (err instanceof PaymentError) throw new ApprovalError(err.message)
      throw err
    }
  }

  // A payment screenshot a teammate checked against their account: the order counts as paid from now.
  if (item.kind === 'payment_check') {
    const orderId = String(item.payload.orderId)
    // The amount the card asked about (an advance, or what was due), never what the screenshot was read as.
    const expected = typeof item.payload.expected === 'number' ? item.payload.expected : undefined
    const before = await getOrder(db, orderId)
    try {
      await markOrderPaid(db, orderId, teammate, { amount: expected })
    } catch (err) {
      if (err instanceof OrderError) throw new ApprovalError(err.message)
      throw err
    }
    const order = await getOrder(db, orderId)
    if (order && before) {
      await thankCustomer(db, queue, order, formatMoney(order.amountPaid - before.amountPaid, order.currency))
    }
    return order?.paymentStatus === 'partial' ? 'Advance received' : 'Marked paid'
  }

  // A custom action: run it now, then the AI tells the customer the outcome in its own words.
  const [tool] = await db
    .select()
    .from(aiTools)
    .where(eq(aiTools.id, String(item.payload.toolId)))
  if (!tool) throw new ApprovalError('That tool no longer exists')
  const input = (item.payload.input ?? {}) as Record<string, unknown>
  const [chat] = await db
    .select({ contactId: conversations.contactId })
    .from(conversations)
    .where(eq(conversations.id, item.conversationId))
  const profile = chat ? await getCustomerProfile(db, chat.contactId) : undefined
  const result = await callTool(tool, tool.secretEncrypted ? decryptSecret(tool.secretEncrypted) : null, input, {
    name: profile?.name,
    phone: profile?.phone,
    email: profile?.email,
  })
  await db.insert(aiToolCalls).values({
    toolId: tool.id,
    conversationId: item.conversationId,
    input,
    ok: result.ok,
    status: result.status,
    durationMs: result.durationMs,
    error: result.error,
  })
  const [question] = await db
    .insert(ownerQuestions)
    .values({
      conversationId: item.conversationId,
      question: `May I ${item.summary.charAt(0).toLowerCase()}${item.summary.slice(1)}?`,
      status: 'answered',
      answer: result.ok
        ? `Yes, approved and done. Result: ${result.body.slice(0, 600)}`
        : `Approved, but it failed: ${result.error ?? 'unknown error'}. Say a teammate will follow up.`,
      answeredByUserId: teammate.id,
      answeredAt: new Date(),
    })
    .returning({ id: ownerQuestions.id })
  if (question)
    await queue.send(QUEUES.ownerAnswer, { questionId: question.id } satisfies OwnerAnswerJob, { retryLimit: 2 })
  return result.ok
    ? 'Done. The AI is telling the customer.'
    : 'The action failed; the AI will tell the customer a teammate will follow up.'
}
