import {
  type DiscountCode,
  type DiscountCodeBody,
  formatMoney,
  type PointsCard,
  type ReferralOffer,
  type StampCard,
} from '@harbor/shared'
import { and, asc, desc, eq, inArray, ne, sql } from 'drizzle-orm'
import { requestApproval } from './approvals.ts'
import type { Db } from './index.ts'
import {
  approvals,
  contacts,
  conversations,
  discountCodes,
  orders,
  products,
  productVariants,
  workspaceSettings,
} from './schema.ts'

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]
type Row = typeof discountCodes.$inferSelect

/** Codes are kept and matched in upper case: customers type them any way. */
export const normalCode = (code: string) => code.trim().toUpperCase()

const money = (amount: number) => Math.round(amount * 100) / 100

/** What a code takes off an items total: never more than the items, never below 0. */
export function discountAmount(row: Pick<Row, 'kind' | 'value'>, subtotal: number) {
  const off = row.kind === 'percent' ? (subtotal * row.value) / 100 : row.value
  return money(Math.max(0, Math.min(subtotal, off)))
}

/** Orders a code went on, not counting cancelled ones (or the order being changed). */
async function uses(db: Db | Tx, code: string, where?: { contactId?: string; notOrderId?: string }) {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(orders)
    .where(
      and(
        eq(orders.discountCode, code),
        ne(orders.status, 'cancelled'),
        where?.contactId ? eq(orders.contactId, where.contactId) : undefined,
        where?.notOrderId ? ne(orders.id, where.notOrderId) : undefined,
      ),
    )
  return row?.n ?? 0
}

export type CodeCheck =
  | { works: true; code: string; amount: number; row: Row }
  | { works: false; code: string; reason: string; row?: Row }

/**
 * Whether a code works for this customer and items total, and what it takes off: every rule is checked here, never
 * by the model. `notOrderId` leaves out the order the code is already on, so changing that order still works.
 */
export async function checkDiscountCode(
  db: Db | Tx,
  input: {
    code: string
    subtotal: number
    contactId: string
    notOrderId?: string
    currency?: string
    /** The order's items; left out when there is no order yet (the code is only looked up). */
    variantIds?: (string | null)[]
  },
): Promise<CodeCheck> {
  const code = normalCode(input.code)
  const [row] = await db.select().from(discountCodes).where(eq(discountCodes.code, code))
  if (!row || !row.enabled) return { works: false, code, reason: 'There is no such code' }
  if (row.endsAt && row.endsAt < new Date()) return { works: false, code, row, reason: 'The code has ended' }
  if (row.contactId && row.contactId !== input.contactId) {
    return { works: false, code, row, reason: 'The code is for another customer' }
  }
  if (row.referrerId) {
    if (row.referrerId === input.contactId)
      return { works: false, code, row, reason: 'It’s their own code, for friends' }
    const [ordered] = await db
      .select({ id: orders.id })
      .from(orders)
      .where(
        and(
          eq(orders.contactId, input.contactId),
          ne(orders.status, 'cancelled'),
          input.notOrderId ? ne(orders.id, input.notOrderId) : undefined,
        ),
      )
      .limit(1)
    if (ordered) return { works: false, code, row, reason: 'Friend codes are for a first order' }
  }
  // A bundle: every product it names must be in the order.
  if (row.products.length && input.variantIds) {
    const ids = input.variantIds.filter((v): v is string => Boolean(v))
    const inOrder = ids.length
      ? await db
          .select({ productId: productVariants.productId })
          .from(productVariants)
          .where(inArray(productVariants.id, ids))
      : []
    const have = new Set(inOrder.map((v) => v.productId))
    const missing = row.products.filter((p) => !have.has(p))
    if (missing.length) {
      const names = await db.select({ name: products.name }).from(products).where(inArray(products.id, missing))
      return { works: false, code, row, reason: `It needs ${names.map((n) => n.name).join(' and ')} in the order too` }
    }
  }
  if (input.subtotal < row.minOrder) {
    return { works: false, code, row, reason: `The items must come to at least ${row.minOrder}` }
  }
  if (row.maxUses != null && (await uses(db, code, { notOrderId: input.notOrderId })) >= row.maxUses) {
    return { works: false, code, row, reason: 'The code has been used up' }
  }
  if ((await uses(db, code, { contactId: input.contactId, notOrderId: input.notOrderId })) >= row.perCustomer) {
    return { works: false, code, row, reason: 'This customer has already used the code' }
  }
  return { works: true, code, row, amount: discountAmount(row, input.subtotal) }
}

/** The discount on an order whose items changed: the same code worked out again, or none once it no longer fits. */
export async function rediscount(
  tx: Db | Tx,
  order: { id: string; contactId: string; discountCode: string | null },
  subtotal: number,
  variantIds?: (string | null)[],
) {
  if (!order.discountCode) return { discount: 0, discountCode: null }
  const check = await checkDiscountCode(tx, {
    code: order.discountCode,
    subtotal,
    contactId: order.contactId,
    notOrderId: order.id,
    variantIds,
  })
  return check.works ? { discount: check.amount, discountCode: check.code } : { discount: 0, discountCode: null }
}

/** Whether the shop made any codes that are on, so the AI is given the tool to check them. */
export async function hasDiscountCodes(db: Db) {
  const [row] = await db
    .select({ id: discountCodes.id })
    .from(discountCodes)
    .where(eq(discountCodes.enabled, true))
    .limit(1)
  return Boolean(row)
}

export async function listDiscountCodes(db: Db): Promise<DiscountCode[]> {
  const rows = await db
    .select({ code: discountCodes, contactName: contacts.name })
    .from(discountCodes)
    .leftJoin(contacts, eq(contacts.id, discountCodes.contactId))
    .orderBy(asc(discountCodes.enabled), asc(discountCodes.createdAt))
  const used = await db
    .select({ code: orders.discountCode, n: sql<number>`count(*)::int` })
    .from(orders)
    .where(and(sql`${orders.discountCode} is not null`, ne(orders.status, 'cancelled')))
    .groupBy(orders.discountCode)
  const usedBy = new Map(used.map((u) => [u.code, u.n]))
  return rows
    .map(({ code: r, contactName }) => ({
      id: r.id,
      code: r.code,
      kind: r.kind,
      value: r.value,
      minOrder: r.minOrder,
      maxUses: r.maxUses,
      perCustomer: r.perCustomer,
      contact: r.contactId ? { id: r.contactId, name: contactName } : null,
      endsAt: r.endsAt?.toISOString() ?? null,
      enabled: r.enabled,
      note: r.note,
      products: r.products,
      used: usedBy.get(r.code) ?? 0,
      createdAt: r.createdAt.toISOString(),
    }))
    .sort((a, b) => Number(b.enabled) - Number(a.enabled) || b.createdAt.localeCompare(a.createdAt))
}

export class DiscountCodeTaken extends Error {}

/** A one-time code only this customer can use (a referral thank-you): "THANKS" and four digits. */
export async function saveThankYouCode(
  db: Db,
  contactId: string,
  off: ReferralOffer['reward'],
  note: string,
  points?: number,
) {
  for (let tries = 0; tries < 5; tries++) {
    const code = `THANKS${Math.floor(1000 + Math.random() * 9000)}`
    const [made] = await db
      .insert(discountCodes)
      .values({ code, kind: off.kind, value: off.value, perCustomer: 1, maxUses: 1, contactId, note, points })
      .onConflictDoNothing()
      .returning({ code: discountCodes.code })
    if (made) return made.code
  }
  throw new Error('Could not make a thank-you code')
}

/** The shop's refer-a-friend offer, or null when it's off. */
export async function referralOffer(db: Db | Tx) {
  const [row] = await db.select({ referral: workspaceSettings.referral }).from(workspaceSettings)
  return row?.referral ?? null
}

export async function saveReferralOffer(db: Db, offer: ReferralOffer | null) {
  await db
    .insert(workspaceSettings)
    .values({ referral: offer })
    .onConflictDoUpdate({
      target: workspaceSettings.shopId,
      set: { referral: offer },
    })
}

/**
 * A customer's own refer-a-friend code, made the first time they ask: their first name and four digits
 * ("SITA4821"), giving friends the shop's offer. Undefined while refer-a-friend is off.
 */
export async function referralCodeFor(db: Db, contactId: string) {
  const offer = await referralOffer(db)
  if (!offer) return undefined
  const [mine] = await db.select().from(discountCodes).where(eq(discountCodes.referrerId, contactId)).limit(1)
  if (mine) return { code: mine.code, offer }
  const [who] = await db.select({ name: contacts.name }).from(contacts).where(eq(contacts.id, contactId))
  const first = (who?.name ?? '')
    .split(/\s+/)[0]
    ?.normalize('NFKD')
    .replace(/[^A-Za-z]/g, '')
    .toUpperCase()
    .slice(0, 10)
  for (let tries = 0; tries < 5; tries++) {
    const code = `${first || 'FRIEND'}${Math.floor(1000 + Math.random() * 9000)}`
    const [made] = await db
      .insert(discountCodes)
      .values({
        code,
        kind: offer.friend.kind,
        value: offer.friend.value,
        perCustomer: 1,
        referrerId: contactId,
        note: 'Refer a friend',
      })
      .onConflictDoNothing()
      .returning({ code: discountCodes.code })
    if (made) return { code: made.code, offer }
  }
  throw new Error('Could not make a referral code')
}

/**
 * A friend's order with a referral code was confirmed: the customer who shared it gets a thank-you code once the
 * owner approves (an ask on Today in their chat). Once per order; nothing when the sharer has no chat to send it in.
 */
export async function askReferralReward(db: Db | Tx, orderId: string) {
  const [order] = await db
    .select({
      number: orders.number,
      code: orders.discountCode,
      contactId: orders.contactId,
      currency: orders.currency,
    })
    .from(orders)
    .where(eq(orders.id, orderId))
  if (!order?.code) return
  const [row] = await db.select().from(discountCodes).where(eq(discountCodes.code, order.code))
  const offer = await referralOffer(db)
  if (!row?.referrerId || !offer) return
  const [chat] = await db
    .select({ id: conversations.id })
    .from(conversations)
    .where(eq(conversations.contactId, row.referrerId))
    .orderBy(desc(conversations.lastMessageAt))
    .limit(1)
  if (!chat) return
  const [friend] = await db.select({ name: contacts.name }).from(contacts).where(eq(contacts.id, order.contactId))
  const [sharer] = await db.select({ name: contacts.name }).from(contacts).where(eq(contacts.id, row.referrerId))
  const off = offText(offer.reward, order.currency)
  await requestApproval(db as Db, {
    kind: 'reward',
    conversationId: chat.id,
    summary: `Thank ${sharer?.name ?? 'them'}: ${friend?.name ?? 'a friend'} ordered with their code (#${order.number}). Give ${off} their next order.`,
    payload: {
      contactId: row.referrerId,
      off: offer.reward,
      note: `Thanks for referring ${friend?.name ?? 'a friend'} (#${order.number})`,
      message: `Thank you for sending ${friend?.name ?? 'a friend'} our way! Here is ${off} your next order: {code}`,
      reason: 'referral',
      orderId,
    } satisfies RewardAsk,
  })
}

/** A thank-you waiting for the owner: whom it's for, what it takes off, and the message with {code} in it. */
export type RewardAsk = {
  contactId: string
  off: ReferralOffer['reward']
  note: string
  message: string
  reason: 'referral' | 'stamps' | 'points'
  /** The order that earned it; none for points a customer asked to use. */
  orderId?: string
  /** Points it uses, kept on the code it makes. */
  points?: number
}

const offText = (off: ReferralOffer['reward'], currency: string) =>
  off.kind === 'percent' ? `${off.value}% off` : `${formatMoney(off.value, currency)} off`

/** A stamp card note starts every code it gives, so the stamps it used are counted from them. */
const STAMP_NOTE = 'Stamp card'

/** A customer's stamps: orders confirmed (not cancelled) less the ones already turned into thank-yous. */
export async function stampsFor(db: Db | Tx, contactId: string) {
  const card = await stampCard(db)
  if (!card) return undefined
  const [row] = await db
    .select({
      orders: sql<number>`(select count(*)::int from ${orders} o where o.contact_id = ${contactId} and o.status in ('confirmed', 'fulfilled'))`,
      given: sql<number>`(select count(*)::int from ${discountCodes} d where d.contact_id = ${contactId} and d.note like ${`${STAMP_NOTE}%`})`,
    })
    .from(sql`(select 1) as one`)
  const stamps = Math.max(0, (row?.orders ?? 0) - (row?.given ?? 0) * card.orders)
  return { stamps, card }
}

export async function stampCard(db: Db | Tx) {
  const [row] = await db.select({ stamps: workspaceSettings.stamps }).from(workspaceSettings)
  return row?.stamps ?? null
}

export async function saveStampCard(db: Db, card: StampCard | null) {
  await db
    .insert(workspaceSettings)
    .values({ stamps: card })
    .onConflictDoUpdate({
      target: workspaceSettings.shopId,
      set: { stamps: card },
    })
}

export async function pointsCard(db: Db | Tx) {
  const [row] = await db.select({ points: workspaceSettings.points }).from(workspaceSettings)
  return row?.points ?? null
}

export async function savePointsCard(db: Db, card: PointsCard | null) {
  await db
    .insert(workspaceSettings)
    .values({ points: card })
    .onConflictDoUpdate({ target: workspaceSettings.shopId, set: { points: card } })
}

/**
 * A customer's points: one for every `per` spent on confirmed orders (not cancelled), less the points codes made
 * from them used and any waiting for the owner. Undefined when the shop has no points.
 */
export async function pointsFor(db: Db | Tx, contactId: string) {
  const card = await pointsCard(db)
  if (!card) return undefined
  const [row] = await db
    .select({
      spent: sql<number>`(select coalesce(sum(o.total), 0)::float from ${orders} o where o.contact_id = ${contactId} and o.status in ('confirmed', 'fulfilled'))`,
      used: sql<number>`(select coalesce(sum(d.points), 0)::int from ${discountCodes} d where d.contact_id = ${contactId} and d.points is not null)`,
      waiting: sql<number>`(select coalesce(sum((a.payload->>'points')::int), 0)::int from ${approvals} a where a.kind = 'reward' and a.status = 'pending' and a.payload->>'reason' = 'points' and a.payload->>'contactId' = ${contactId})`,
    })
    .from(sql`(select 1) as one`)
  const earned = Math.floor((row?.spent ?? 0) / card.per)
  const points = Math.max(0, earned - (row?.used ?? 0) - (row?.waiting ?? 0))
  return { points, worth: Math.floor(points * card.worth * 100) / 100, waiting: row?.waiting ?? 0, card }
}

export class PointsError extends Error {}

/**
 * A customer wants to use points: what they take off waits for the owner on Today, as every money move does.
 * Approved, a one-time code for that amount goes to them in the chat.
 */
export async function askPointsUse(db: Db, input: { contactId: string; conversationId: string; points: number }) {
  const status = await pointsFor(db, input.contactId)
  if (!status) throw new PointsError('The shop has no points.')
  const points = Math.floor(input.points)
  if (points < 1) throw new PointsError('Use at least one point.')
  if (points > status.points) throw new PointsError(`They have ${status.points} points.`)
  const [shop] = await db.select({ currency: workspaceSettings.currency }).from(workspaceSettings)
  const currency = shop?.currency ?? 'USD'
  const value = Math.floor(points * status.card.worth * 100) / 100
  const [who] = await db.select({ name: contacts.name }).from(contacts).where(eq(contacts.id, input.contactId))
  await requestApproval(db, {
    kind: 'reward',
    conversationId: input.conversationId,
    summary: `${who?.name ?? 'A customer'} wants to use ${points} points: ${formatMoney(value, currency)} off their next order.`,
    payload: {
      contactId: input.contactId,
      off: { kind: 'amount', value },
      note: `Points · ${points}`,
      message: `Here is ${formatMoney(value, currency)} off your next order, from your points: {code}`,
      reason: 'points',
      points,
    } satisfies RewardAsk,
  })
  return { points, value: formatMoney(value, currency) }
}

/**
 * A confirmed order filled a customer's stamp card: their thank-you waits for the owner on Today, once (not while
 * one is already waiting), in the order's chat.
 */
export async function askStampReward(db: Db | Tx, orderId: string) {
  const [order] = await db
    .select({
      number: orders.number,
      contactId: orders.contactId,
      chat: orders.conversationId,
      currency: orders.currency,
    })
    .from(orders)
    .where(eq(orders.id, orderId))
  if (!order) return
  const status = await stampsFor(db, order.contactId)
  if (!status || status.stamps < status.card.orders) return
  const [waiting] = await db
    .select({ id: approvals.id })
    .from(approvals)
    .where(
      and(
        eq(approvals.kind, 'reward'),
        eq(approvals.status, 'pending'),
        sql`${approvals.payload}->>'reason' = 'stamps' and ${approvals.payload}->>'contactId' = ${order.contactId}`,
      ),
    )
  if (waiting) return
  const [chat] = order.chat
    ? [{ id: order.chat }]
    : await db
        .select({ id: conversations.id })
        .from(conversations)
        .where(eq(conversations.contactId, order.contactId))
        .orderBy(desc(conversations.lastMessageAt))
        .limit(1)
  if (!chat) return
  const [who] = await db.select({ name: contacts.name }).from(contacts).where(eq(contacts.id, order.contactId))
  const off = offText(status.card.reward, order.currency)
  await requestApproval(db as Db, {
    kind: 'reward',
    conversationId: chat.id,
    summary: `${who?.name ?? 'A customer'} filled their stamp card (${status.card.orders} orders). Give ${off} their next order.`,
    payload: {
      contactId: order.contactId,
      off: status.card.reward,
      note: `${STAMP_NOTE}: ${status.card.orders} orders (#${order.number})`,
      message: `That’s ${status.card.orders} orders, thank you! Here is ${off} your next one: {code}`,
      reason: 'stamps',
      orderId,
    } satisfies RewardAsk,
  })
}

/**
 * The bundles each product is part of (codes that need several products together), for the AI to offer when it
 * shows the product: the code, what it takes off, and the other products it needs.
 */
export async function bundlesFor(db: Db, productIds: string[]) {
  const found = new Map<string, { code: string; off: string; with: string[] }[]>()
  if (!productIds.length) return found
  const rows = await db
    .select()
    .from(discountCodes)
    .where(
      and(
        eq(discountCodes.enabled, true),
        sql`cardinality(${discountCodes.products}) > 1`,
        sql`${discountCodes.products} && ${sql`array[${sql.join(
          productIds.map((id) => sql`${id}`),
          sql`, `,
        )}]::uuid[]`}`,
        sql`(${discountCodes.endsAt} is null or ${discountCodes.endsAt} > now())`,
        sql`${discountCodes.contactId} is null`,
      ),
    )
  if (!rows.length) return found
  const names = new Map(
    (
      await db
        .select({ id: products.id, name: products.name })
        .from(products)
        .where(inArray(products.id, [...new Set(rows.flatMap((r) => r.products))]))
    ).map((p) => [p.id, p.name]),
  )
  const [shop] = await db.select({ currency: workspaceSettings.currency }).from(workspaceSettings)
  for (const r of rows) {
    const off = r.kind === 'percent' ? `${r.value}% off the items` : `${r.value} ${shop?.currency ?? ''} off the items`
    for (const id of r.products.filter((p) => productIds.includes(p))) {
      const others = r.products.filter((p) => p !== id).map((p) => names.get(p) ?? 'another product')
      found.set(id, [...(found.get(id) ?? []), { code: r.code, off: off.trim(), with: others }])
    }
  }
  return found
}

/** Adds a code, or changes one when `id` is given. Two codes can't share a name. */
export async function saveDiscountCode(db: Db, body: DiscountCodeBody, id?: string) {
  const values = { ...body, code: normalCode(body.code), endsAt: body.endsAt ? new Date(body.endsAt) : null }
  const [clash] = await db
    .select({ id: discountCodes.id })
    .from(discountCodes)
    .where(and(eq(discountCodes.code, values.code), id ? ne(discountCodes.id, id) : undefined))
  if (clash) throw new DiscountCodeTaken(`${values.code} is already a code`)
  if (id) {
    const [row] = await db
      .update(discountCodes)
      .set({ ...values, updatedAt: new Date() })
      .where(eq(discountCodes.id, id))
      .returning()
    return row
  }
  const [row] = await db.insert(discountCodes).values(values).returning()
  return row
}

export async function deleteDiscountCode(db: Db, id: string) {
  await db.delete(discountCodes).where(eq(discountCodes.id, id))
}
