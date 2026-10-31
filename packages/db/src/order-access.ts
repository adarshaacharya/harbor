import { samePhone } from '@omni/shared'
import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm'
import type { Db } from './index.ts'
import { notifyTeam } from './notifications.ts'
import { listOrders } from './orders.ts'
import { contactIdentities, orderChecks, orders } from './schema.ts'

/**
 * Which orders a customer in a chat may hear about, decided here in code so no message can talk the AI past it.
 * Like Shopify's agents (only orders they placed) and Google's UCP (only after the buyer logs in), a chat sees
 * the orders it can prove are the customer's:
 *   - orders placed from the customer's own profile;
 *   - orders whose phone is the customer's WhatsApp number, which WhatsApp itself vouches for;
 *   - orders opened in this chat with the order number and the phone on it, the way Shopify chat and Tidio
 *     ask for number + email, with limits against guessing.
 */
export const ORDER_CHECK_LIMITS = {
  /** Wrong tries in one chat before a teammate takes over. */
  perChat: 3,
  /** Wrong tries on one order number, across all chats, before it stays shut... */
  perOrder: 5,
  /** ...for this long; also the window both counts look back over. */
  hours: 24,
}

/** The customer's orders this chat may talk about, newest first. */
export async function ordersForChat(
  db: Db,
  { conversationId, contactId, limit = 5 }: { conversationId: string; contactId: string; limit?: number },
) {
  const [own, phones, opened] = await Promise.all([
    db
      .select({ id: orders.id })
      .from(orders)
      .where(eq(orders.contactId, contactId))
      .orderBy(desc(orders.createdAt))
      .limit(limit),
    db
      .select({ phone: contactIdentities.externalId })
      .from(contactIdentities)
      .where(and(eq(contactIdentities.contactId, contactId), eq(contactIdentities.channel, 'whatsapp'))),
    db
      .select({ id: orderChecks.orderId })
      .from(orderChecks)
      .where(and(eq(orderChecks.conversationId, conversationId), eq(orderChecks.matched, true))),
  ])
  // The last 7 digits narrow the search; samePhone decides.
  const tails = phones.map((p) => p.phone.replace(/\D/g, '').slice(-7)).filter((t) => t.length === 7)
  const byPhone = tails.length
    ? await db
        .select({ id: orders.id, phone: orders.phone })
        .from(orders)
        .where(inArray(sql`right(regexp_replace(${orders.phone}, '[^0-9]', '', 'g'), 7)`, tails))
    : []
  const ids = new Set([
    ...own.map((o) => o.id),
    ...byPhone.filter((o) => phones.some((p) => samePhone(p.phone, o.phone))).map((o) => o.id),
    ...opened.flatMap((o) => (o.id ? [o.id] : [])),
  ])
  return listOrders(db, { ids: [...ids], limit })
}

/** An order kept somewhere else (the shop's online store), found by its number: who it belongs to, and its view. */
export type OrderElsewhere<T> = { phone: string | null; email: string | null; view: T }

export type OrderCheck<T = unknown> =
  | { result: 'opened'; orderId: string }
  /** Found in the shop's online store instead; `view` is what the customer may hear. */
  | { result: 'opened-elsewhere'; view: T }
  | { result: 'no-match'; triesLeft: number }
  /** This chat used up its tries. */
  | { result: 'too-many-tries' }
  /** The order number had too many wrong tries lately, from any chat. */
  | { result: 'locked' }

/**
 * Tries to open an order for a chat with its number and the phone on it. A missing order and a wrong phone look
 * the same to the customer, so order numbers can't be fished for. The team hears when an order gets locked.
 */
export async function checkOrder<T = unknown>(
  db: Db,
  {
    conversationId,
    orderNumber,
    phone,
    email,
    elsewhere,
  }: {
    conversationId: string
    orderNumber: number
    phone?: string
    email?: string
    /** Looks the number up in the shop's online store when it isn't one of ours. */
    elsewhere?: (orderNumber: number) => Promise<OrderElsewhere<T> | null>
  },
): Promise<OrderCheck<T>> {
  const { perChat, perOrder, hours } = ORDER_CHECK_LIMITS
  const since = new Date(Date.now() - hours * 3_600_000)
  const failures = async (where: ReturnType<typeof eq>) => {
    const [row] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(orderChecks)
      .where(and(where, eq(orderChecks.matched, false), gte(orderChecks.createdAt, since)))
    return row?.n ?? 0
  }
  const [chatFails, numberFails] = await Promise.all([
    failures(eq(orderChecks.conversationId, conversationId)),
    failures(eq(orderChecks.orderNumber, orderNumber)),
  ])
  if (chatFails >= perChat) return { result: 'too-many-tries' }
  if (numberFails >= perOrder) return { result: 'locked' }

  const [order] = await db
    .select({ id: orders.id, phone: orders.phone })
    .from(orders)
    .where(eq(orders.number, orderNumber))
  // Not one of ours: maybe the shop's online store has it. It must match the same way: phone, or the email on it.
  const store = !order && elsewhere ? await elsewhere(orderNumber).catch(() => null) : null
  const sameEmail = (a: string | null | undefined) =>
    Boolean(email && a && a.trim().toLowerCase() === email.trim().toLowerCase())
  const matched = order
    ? Boolean(phone && samePhone(order.phone, phone))
    : Boolean(store && ((phone && samePhone(store.phone, phone)) || sameEmail(store.email)))
  await db.insert(orderChecks).values({ conversationId, orderNumber, orderId: order?.id ?? null, matched })
  if (order && matched) return { result: 'opened', orderId: order.id }
  if (store && matched) return { result: 'opened-elsewhere', view: store.view }

  if (order && numberFails + 1 === perOrder) {
    await notifyTeam(db, {
      kind: 'order',
      orderId: order.id,
      conversationId,
      actorType: 'ai',
      body: `Someone gave the wrong phone for order #${orderNumber} ${perOrder} times. The AI won't share it for ${hours} hours.`,
    })
  }
  const triesLeft = perChat - chatFails - 1
  return triesLeft > 0 ? { result: 'no-match', triesLeft } : { result: 'too-many-tries' }
}
