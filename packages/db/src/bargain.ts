import { and, desc, eq, gt } from 'drizzle-orm'
import type { Db } from './index.ts'
import { priceOffers } from './schema.ts'

/** How long an offered price holds. */
export const OFFER_HOURS = 48

/**
 * The lowest price for one, worked out here and never by the model: the catalogue price less the shop's largest
 * discount, and never under cost plus the shop's minimum margin when the size has a cost price.
 */
export function bargainFloor(input: {
  price: number
  cost: number | null
  maxDiscountPercent: number
  minMarginPercent: number
}) {
  const byDiscount = input.price * (1 - input.maxDiscountPercent / 100)
  const byCost = input.cost != null ? input.cost * (1 + input.minMarginPercent / 100) : 0
  return Math.min(input.price, Math.max(byDiscount, byCost))
}

/** The open offers in a chat: the latest approved one per size, not expired (refused tries are round 0). */
export async function openOffers(db: Db, conversationId: string) {
  const rows = await db
    .select()
    .from(priceOffers)
    .where(
      and(
        eq(priceOffers.conversationId, conversationId),
        gt(priceOffers.expiresAt, new Date()),
        gt(priceOffers.round, 0),
      ),
    )
    .orderBy(desc(priceOffers.createdAt))
  const latest = new Map<string, (typeof rows)[number]>()
  for (const r of rows) if (!latest.has(r.variantId)) latest.set(r.variantId, r)
  return latest
}
