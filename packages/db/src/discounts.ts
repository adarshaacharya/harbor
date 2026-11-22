import type { DiscountCode, DiscountCodeBody } from '@omni/shared'
import { and, asc, eq, ne, sql } from 'drizzle-orm'
import type { Db } from './index.ts'
import { contacts, discountCodes, orders } from './schema.ts'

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
  input: { code: string; subtotal: number; contactId: string; notOrderId?: string; currency?: string },
): Promise<CodeCheck> {
  const code = normalCode(input.code)
  const [row] = await db.select().from(discountCodes).where(eq(discountCodes.code, code))
  if (!row || !row.enabled) return { works: false, code, reason: 'There is no such code' }
  if (row.endsAt && row.endsAt < new Date()) return { works: false, code, row, reason: 'The code has ended' }
  if (row.contactId && row.contactId !== input.contactId) {
    return { works: false, code, row, reason: 'The code is for another customer' }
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
) {
  if (!order.discountCode) return { discount: 0, discountCode: null }
  const check = await checkDiscountCode(tx, {
    code: order.discountCode,
    subtotal,
    contactId: order.contactId,
    notOrderId: order.id,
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
      used: usedBy.get(r.code) ?? 0,
      createdAt: r.createdAt.toISOString(),
    }))
    .sort((a, b) => Number(b.enabled) - Number(a.enabled) || b.createdAt.localeCompare(a.createdAt))
}

export class DiscountCodeTaken extends Error {}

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
