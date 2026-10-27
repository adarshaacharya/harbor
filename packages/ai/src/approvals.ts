import {
  aiToolCalls,
  aiTools,
  and,
  approvals,
  conversations,
  type Db,
  decryptSecret,
  eq,
  getCustomerProfile,
  messages,
  ownerQuestions,
  type Queue,
  sendAiMessage,
} from '@omni/db'
import { PaymentError } from '@omni/payments'
import { paymentLink } from '@omni/payments/service'
import { formatMoney, type OwnerAnswerJob, QUEUES } from '@omni/shared'
import { callTool } from './custom-tools.ts'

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
  if (!decision.approve) {
    if (item.kind === 'custom_action' || item.kind === 'payment_link') {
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
      traceId: item.aiTraceId,
    })
    return 'Sent'
  }

  if (item.kind === 'payment_link') {
    const orderId = String(item.payload.orderId)
    try {
      const link = await paymentLink(db, orderId)
      await sendAiMessage(db, queue, {
        conversationId: item.conversationId,
        text: `Here is your payment link for order #${link.order.number} (${formatMoney(link.order.total, link.order.currency)}): ${link.url}`,
      })
      return 'Payment link sent'
    } catch (err) {
      if (err instanceof PaymentError) throw new ApprovalError(err.message)
      throw err
    }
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
