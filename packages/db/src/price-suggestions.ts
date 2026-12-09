import type { PriceSuggestion } from '@harbor/shared'
import { and, desc, eq } from 'drizzle-orm'
import { syncedVariantIds } from './catalog.ts'
import { makeChanges } from './changes.ts'
import type { Db } from './index.ts'
import { priceSuggestions, products, productVariants } from './schema.ts'

export class PriceSuggestionError extends Error {}

/**
 * A routine's new price for one option, waiting for the owner; it replaces an open one for the same option. Options
 * synced from a store or sheet are refused (their prices are set there), and so is one at its price already.
 */
export async function suggestPrice(
  db: Db,
  input: { variantId: string; price: number; reason: string; routineId?: string | null },
) {
  const [v] = await db
    .select({ price: productVariants.price })
    .from(productVariants)
    .where(eq(productVariants.id, input.variantId))
  if (!v) throw new PriceSuggestionError('No such product option')
  if ((await syncedVariantIds(db, [input.variantId])).size)
    throw new PriceSuggestionError('Its price comes from the shop’s store or sheet: suggest it there')
  if (v.price === input.price) throw new PriceSuggestionError('It already has that price')
  return db.transaction(async (tx) => {
    await tx
      .update(priceSuggestions)
      .set({ status: 'dismissed', decidedAt: new Date() })
      .where(and(eq(priceSuggestions.variantId, input.variantId), eq(priceSuggestions.status, 'open')))
    const [row] = await tx
      .insert(priceSuggestions)
      .values({ ...input, reason: input.reason.trim(), routineId: input.routineId ?? null })
      .returning({ id: priceSuggestions.id })
    return row?.id
  })
}

/** Open suggestions, newest first, with the option's price now. */
export async function listPriceSuggestions(db: Db): Promise<PriceSuggestion[]> {
  const rows = await db
    .select({
      id: priceSuggestions.id,
      productId: products.id,
      product: products.name,
      label: productVariants.label,
      currency: products.currency,
      current: productVariants.price,
      price: priceSuggestions.price,
      reason: priceSuggestions.reason,
      createdAt: priceSuggestions.createdAt,
    })
    .from(priceSuggestions)
    .innerJoin(productVariants, eq(productVariants.id, priceSuggestions.variantId))
    .innerJoin(products, eq(products.id, productVariants.productId))
    .where(eq(priceSuggestions.status, 'open'))
    .orderBy(desc(priceSuggestions.createdAt))
    .limit(50)
  return rows.map(({ product, label, createdAt, ...r }) => ({
    ...r,
    name: label === 'Default' ? product : `${product} (${label})`,
    createdAt: createdAt.toISOString(),
  }))
}

/** The owner's answer: apply makes the price change (one they can undo), dismiss only closes it. */
export async function decidePriceSuggestion(db: Db, id: string, apply: boolean, userId: string) {
  const [s] = await db
    .update(priceSuggestions)
    .set({ status: apply ? 'applied' : 'dismissed', decidedAt: new Date(), decidedByUserId: userId })
    .where(and(eq(priceSuggestions.id, id), eq(priceSuggestions.status, 'open')))
    .returning({ variantId: priceSuggestions.variantId, price: priceSuggestions.price })
  if (!s) throw new PriceSuggestionError('That suggestion was already answered')
  if (!apply) return {}
  const made = await makeChanges(db, [{ kind: 'variant', id: s.variantId, set: { price: s.price } }], {
    userId,
    via: 'app',
  })
  return made.changed ? { changeId: made.batchId } : {}
}
