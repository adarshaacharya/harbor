import { desc, eq, inArray, sql } from 'drizzle-orm'
import type { Db } from './index.ts'
import { productVariants, stockMoves } from './schema.ts'

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]

/**
 * Says why the stock changes made next in this transaction happen, for the stock history the database trigger
 * writes ("sale", "#1042"). Lasts until the transaction ends; outside one it would do nothing.
 */
export async function stockReason(tx: Tx, reason: string, ref?: string) {
  await tx.execute(
    sql`select set_config('harbor.stock_reason', ${reason}, true), set_config('harbor.stock_ref', ${ref ?? ''}, true)`,
  )
}

/** A product's stock history, newest first: each option's change, what it came to, and why. */
export async function stockHistory(db: Db, productId: string, limit = 50) {
  const variants = await db
    .select({ id: productVariants.id, label: productVariants.label })
    .from(productVariants)
    .where(eq(productVariants.productId, productId))
  if (variants.length === 0) return []
  const label = new Map(variants.map((v) => [v.id, v.label]))
  const rows = await db
    .select()
    .from(stockMoves)
    .where(inArray(stockMoves.variantId, [...label.keys()]))
    .orderBy(desc(stockMoves.createdAt))
    .limit(limit)
  return rows.map((r) => ({
    id: r.id,
    variant: label.get(r.variantId) ?? '',
    change: r.change,
    stockAfter: r.stockAfter,
    reason: r.reason,
    ref: r.ref,
    at: r.createdAt.toISOString(),
  }))
}
