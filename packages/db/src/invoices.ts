import { randomBytes } from 'node:crypto'
import { and, eq, isNull } from 'drizzle-orm'
import type { Db } from './index.ts'
import { orders } from './schema.ts'

/** The token of an order's invoice link, made once and kept, so a link already sent keeps working. */
export async function invoiceToken(db: Db, orderId: string) {
  const [made] = await db
    .update(orders)
    .set({ invoiceToken: randomBytes(18).toString('base64url') })
    .where(and(eq(orders.id, orderId), isNull(orders.invoiceToken)))
    .returning({ token: orders.invoiceToken })
  if (made?.token) return made.token
  const [row] = await db.select({ token: orders.invoiceToken }).from(orders).where(eq(orders.id, orderId))
  return row?.token ?? undefined
}

/** The order behind an invoice link, with its shop, for the public page. Read before the shop is known. */
export async function invoiceOrder(db: Db, token: string) {
  const [row] = await db
    .select({ id: orders.id, shopId: orders.shopId })
    .from(orders)
    .where(eq(orders.invoiceToken, token))
  return row
}
