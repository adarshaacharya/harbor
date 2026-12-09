import { samePhone } from '@harbor/shared'
import { and, desc, eq, gte, inArray, isNull, sql } from 'drizzle-orm'
import { verifiedTargets } from './chat-codes.ts'
import type { Db } from './index.ts'
import { notifyTeam } from './notifications.ts'
import { listOrders } from './orders.ts'
import { contactIdentities, contacts, orderChecks, orders, returns } from './schema.ts'

/**
 * Which orders a customer in a chat may hear about and change, decided here in code so no message can talk the AI
 * past it. Like Shopify's agents (only orders they placed) and Google's UCP (only after the buyer logs in), a chat
 * sees the orders it can prove are the customer's, and how well it proved it (OrderTrust):
 *   - own: placed from the customer's own profile;
 *   - channel: the order's phone is the customer's WhatsApp number, which WhatsApp itself vouches for;
 *   - claimed: opened in this chat with the order number and the phone on it, the way Shopify chat and Tidio ask
 *     for number + email, with limits against guessing. Anyone holding the parcel slip knows both, so (like Fin,
 *     which asks for a code before changing data) a claimed order can be read, but changes go to the team;
 *   - verified: on a phone or email the customer proved in this chat with a one-time code (chat-codes.ts), as
 *     Manifest opens a verified customer's order history. Changes follow the shop's permissions, as for channel.
 */
export type OrderTrust = 'own' | 'channel' | 'verified' | 'claimed'

export const ORDER_CHECK_LIMITS = {
  /** Wrong tries in one chat before a teammate takes over. */
  perChat: 3,
  /** Wrong tries on one order number, across all chats, before it stays shut... */
  perOrder: 5,
  /** ...for this long; also the window both counts look back over. */
  hours: 24,
}

type ChatIds = { conversationId: string; contactId: string }

/** The customer's WhatsApp numbers: the phones a channel vouches for. */
async function vouchedPhones(db: Db, contactId: string) {
  const rows = await db
    .select({ phone: contactIdentities.externalId })
    .from(contactIdentities)
    .where(and(eq(contactIdentities.contactId, contactId), eq(contactIdentities.channel, 'whatsapp')))
  return rows.map((r) => r.phone)
}

/** Every order this chat may see, with how it was proved (the strongest way wins). */
async function chatOrderTrust(db: Db, { conversationId, contactId }: ChatIds, limit: number) {
  const [own, phones, opened, proven] = await Promise.all([
    db
      .select({ id: orders.id })
      .from(orders)
      .where(eq(orders.contactId, contactId))
      .orderBy(desc(orders.createdAt))
      .limit(limit),
    vouchedPhones(db, contactId),
    db
      .select({ id: orderChecks.orderId })
      .from(orderChecks)
      .where(and(eq(orderChecks.conversationId, conversationId), eq(orderChecks.matched, true))),
    verifiedOrderIds(db, conversationId, limit),
  ])
  // The last 7 digits narrow the search; samePhone decides.
  const tails = phones.map((p) => p.replace(/\D/g, '').slice(-7)).filter((t) => t.length === 7)
  const byPhone = tails.length
    ? await db
        .select({ id: orders.id, phone: orders.phone })
        .from(orders)
        .where(inArray(sql`right(regexp_replace(${orders.phone}, '[^0-9]', '', 'g'), 7)`, tails))
    : []
  const trust = new Map<string, OrderTrust>()
  for (const o of opened) if (o.id) trust.set(o.id, 'claimed')
  for (const id of proven) trust.set(id, 'verified')
  for (const o of byPhone) if (phones.some((p) => samePhone(p, o.phone))) trust.set(o.id, 'channel')
  for (const o of own) trust.set(o.id, 'own')
  return trust
}

/**
 * Orders on the phones and emails this chat proved with a one-time code: a phone on the order, or an email on the
 * profile of the customer who placed it (or that they email from). Newest first.
 */
async function verifiedOrderIds(db: Db, conversationId: string, limit: number) {
  const proven = await verifiedTargets(db, conversationId)
  if (!proven.length) return []
  const phones = proven.filter((p) => p.via === 'whatsapp').map((p) => p.target)
  const emails = proven.filter((p) => p.via === 'email').map((p) => p.target.toLowerCase())
  const tails = phones.map((p) => p.replace(/\D/g, '').slice(-7)).filter((t) => t.length === 7)
  const [byPhone, byEmail] = await Promise.all([
    tails.length
      ? db
          .select({ id: orders.id, phone: orders.phone })
          .from(orders)
          .where(inArray(sql`right(regexp_replace(${orders.phone}, '[^0-9]', '', 'g'), 7)`, tails))
          .orderBy(desc(orders.createdAt))
          .limit(limit * 4)
      : [],
    emails.length
      ? db
          .select({ id: orders.id })
          .from(orders)
          .where(
            sql`${orders.contactId} in (
              select ${contacts.id} from ${contacts} where lower(${contacts.email}) in ${emails}
              union select ${contactIdentities.contactId} from ${contactIdentities}
                where ${contactIdentities.channel} = 'email' and lower(${contactIdentities.externalId}) in ${emails})`,
          )
          .orderBy(desc(orders.createdAt))
          .limit(limit)
      : [],
  ])
  return [
    ...byPhone.filter((o) => phones.some((p) => samePhone(p, o.phone))).map((o) => o.id),
    ...byEmail.map((o) => o.id),
  ].slice(0, limit)
}

/** The customer's orders this chat may talk about, newest first. */
export async function ordersForChat(db: Db, { limit = 5, ...chat }: ChatIds & { limit?: number }) {
  const trust = await chatOrderTrust(db, chat, limit)
  return listOrders(db, { ids: [...trust.keys()], limit })
}

/** One order this chat may act on, by number, with how it was proved; null when the chat can't show it's theirs. */
export async function orderAccess(db: Db, { orderNumber, ...chat }: ChatIds & { orderNumber: number }) {
  const [order] = await db.select().from(orders).where(eq(orders.number, orderNumber))
  if (!order) return null
  if (order.contactId === chat.contactId) return { order, trust: 'own' as OrderTrust }
  const phones = await vouchedPhones(db, chat.contactId)
  if (phones.some((p) => samePhone(p, order.phone))) return { order, trust: 'channel' as OrderTrust }
  if ((await verifiedOrderIds(db, chat.conversationId, 100)).includes(order.id))
    return { order, trust: 'verified' as OrderTrust }
  const [opened] = await db
    .select({ id: orderChecks.id })
    .from(orderChecks)
    .where(
      and(
        eq(orderChecks.conversationId, chat.conversationId),
        eq(orderChecks.orderId, order.id),
        eq(orderChecks.matched, true),
      ),
    )
    .limit(1)
  return opened ? { order, trust: 'claimed' as OrderTrust } : null
}

/** Sold on credit: the team set a pay-by day, it's part paid, or it was delivered and not paid yet. */
export function onCredit(order: {
  payBy: string | null
  paymentStatus: 'unpaid' | 'partial' | 'paid'
  deliveredAt: Date | null
}) {
  return (
    order.payBy !== null ||
    order.paymentStatus === 'partial' ||
    (order.deliveredAt !== null && order.paymentStatus !== 'paid')
  )
}

/**
 * What a chat has to act on, for the tools the AI is offered (chat-state tools): any order, one not sent yet, one
 * sent, money owed on credit, a return under way. A website order opened with find-order counts as sent.
 */
export type ChatOrderState = { any: boolean; open: boolean; sent: boolean; owes: boolean; returns: boolean }

export async function chatOrderState(db: Db, chat: ChatIds): Promise<ChatOrderState> {
  const trust = await chatOrderTrust(db, chat, 20)
  const [rows, storeOpened, openReturns] = await Promise.all([
    trust.size
      ? db
          .select({
            status: orders.status,
            fulfilledAt: orders.fulfilledAt,
            deliveredAt: orders.deliveredAt,
            payBy: orders.payBy,
            paymentStatus: orders.paymentStatus,
          })
          .from(orders)
          .where(inArray(orders.id, [...trust.keys()]))
      : [],
    db
      .select({ id: orderChecks.id })
      .from(orderChecks)
      .where(
        and(
          eq(orderChecks.conversationId, chat.conversationId),
          eq(orderChecks.matched, true),
          isNull(orderChecks.orderId),
        ),
      )
      .limit(1),
    db
      .select({ id: returns.id })
      .from(returns)
      .where(and(eq(returns.contactId, chat.contactId), sql`${returns.state} in ('asked', 'accepted', 'received')`))
      .limit(1),
  ])
  const live = rows.filter((o) => o.status !== 'cancelled')
  return {
    any: rows.length > 0 || storeOpened.length > 0,
    open: live.some((o) => o.status === 'pending' || o.status === 'confirmed'),
    sent: storeOpened.length > 0 || live.some((o) => o.status === 'fulfilled' || o.deliveredAt !== null),
    owes: live.some((o) => o.paymentStatus !== 'paid' && onCredit(o)),
    returns: openReturns.length > 0,
  }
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
