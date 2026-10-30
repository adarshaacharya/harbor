import { and, approvals, type Db, desc, eq, inArray, messages, ne, orders, requestApproval, sql } from '@omni/db'
import { amountsDue } from '@omni/payments/service'
import { type Attachment, formatMoney } from '@omni/shared'

/** Receipts print O and 0, I and 1 alike, and spaces or dashes vary: "0C1Y-7KZ" is "OC1Y7KZ". */
const sameReference = (ref: ReturnType<typeof sql>) =>
  sql`translate(regexp_replace(upper(${ref}), '[^A-Z0-9]', '', 'g'), 'OI', '01')`

/**
 * A payment screenshot is only the customer's word: it never marks an order paid. The team gets a private note
 * with what the receipt says, and a warning when its transaction ID was already sent before or its amount
 * doesn't match the customer's open order. With an unpaid order, they also get a "Mark paid?" card: one tap
 * once they've seen the money in their account, and nothing happens if nobody taps.
 */
export async function notePaymentPhotos(
  db: Db,
  stored: { conversationId: string; contactId: string; messageId: string },
  attachments: Attachment[],
) {
  for (const a of attachments) {
    if (a.photo?.kind !== 'payment') continue
    const pay = a.photo.payment
    const lines = [
      `Customer sent a payment screenshot${pay?.amount != null ? ` for ${pay.amount}` : ''}${pay?.wallet ? ` via ${pay.wallet}` : ''}${pay?.reference ? ` (ref ${pay.reference})` : ''}. Check your account before marking the order paid.`,
    ]
    if (pay?.reference) {
      const [seen] = await db
        .select({ id: messages.id })
        .from(messages)
        .where(
          and(
            ne(messages.id, stored.messageId),
            sql`exists (select 1 from jsonb_array_elements(${messages.attachments}) f where ${sameReference(sql`f->'photo'->'payment'->>'reference'`)} = ${sameReference(sql`${pay.reference}::text`)})`,
          ),
        )
        .limit(1)
      if (seen) lines.push('⚠️ This transaction ID was already sent in an earlier message.')
    }
    const [open] = await db
      .select()
      .from(orders)
      .where(
        and(
          eq(orders.contactId, stored.contactId),
          inArray(orders.paymentStatus, ['unpaid', 'partial']),
          ne(orders.status, 'cancelled'),
        ),
      )
      .orderBy(desc(orders.createdAt))
      .limit(1)
    // What the order asks for now: the advance, or what's due. A screenshot for the whole due amount counts too.
    const asks = open ? await amountsDue(db, open) : null
    const expected =
      asks && pay?.amount != null && asks.advance && Math.abs(pay.amount - asks.due) < 1
        ? asks.due
        : (asks?.advance ?? asks?.due)
    const money = (n: number) => formatMoney(n, open?.currency ?? '')
    if (open && expected != null && pay?.amount != null && Math.abs(expected - pay.amount) >= 1) {
      lines.push(
        `⚠️ Order #${open.number} asks for ${money(expected)}${asks?.advance === expected ? ' advance' : ''}, the screenshot says ${pay.amount}.`,
      )
    }
    await db.insert(messages).values({
      conversationId: stored.conversationId,
      direction: 'outbound',
      senderType: 'system',
      content: lines.join('\n'),
      isPrivate: true,
      status: 'sent',
    })
    if (!open || expected == null) continue
    const [waiting] = await db
      .select({ id: approvals.id })
      .from(approvals)
      .where(
        and(
          eq(approvals.kind, 'payment_check'),
          eq(approvals.status, 'pending'),
          sql`${approvals.payload}->>'orderId' = ${open.id}`,
        ),
      )
      .limit(1)
    if (waiting) continue
    await requestApproval(db, {
      kind: 'payment_check',
      conversationId: stored.conversationId,
      summary:
        asks?.advance === expected
          ? `Mark the ${money(expected)} advance for order #${open.number} received?`
          : `Mark order #${open.number} paid (${money(expected)})?`,
      text: lines.join('\n'),
      photos: a.url ? [a.url] : [],
      payload: { orderId: open.id, expected, amount: pay?.amount ?? null, reference: pay?.reference ?? null },
    })
  }
}
