import { and, type Db, desc, eq, messages, ne, orders, sql } from '@omni/db'
import type { Attachment } from '@omni/shared'

/** Receipts print O and 0, I and 1 alike, and spaces or dashes vary: "0C1Y-7KZ" is "OC1Y7KZ". */
const sameReference = (ref: ReturnType<typeof sql>) =>
  sql`translate(regexp_replace(upper(${ref}), '[^A-Z0-9]', '', 'g'), 'OI', '01')`

/**
 * A payment screenshot is only the customer's word: it never marks an order paid. The team gets a private note
 * with what the receipt says, and a warning when its transaction ID was already sent before or its amount
 * doesn't match the customer's open order.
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
    if (pay?.amount != null) {
      const [open] = await db
        .select({ number: orders.number, total: orders.total })
        .from(orders)
        .where(
          and(
            eq(orders.contactId, stored.contactId),
            eq(orders.paymentStatus, 'unpaid'),
            ne(orders.status, 'cancelled'),
          ),
        )
        .orderBy(desc(orders.createdAt))
        .limit(1)
      if (open && Math.abs(open.total - pay.amount) >= 1) {
        lines.push(`⚠️ Order #${open.number} is ${open.total}, the screenshot says ${pay.amount}.`)
      }
    }
    await db.insert(messages).values({
      conversationId: stored.conversationId,
      direction: 'outbound',
      senderType: 'system',
      content: lines.join('\n'),
      isPrivate: true,
      status: 'sent',
    })
  }
}
