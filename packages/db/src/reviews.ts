import type { ReviewItem } from '@harbor/shared'
import { and, desc, eq, gte, sql } from 'drizzle-orm'
import type { Db } from './index.ts'
import { contacts, orderItems, orders, productVariants, reviews } from './schema.ts'

/** A review is low at this many stars or fewer: the owner sees it on Today. */
export const LOW_REVIEW = 2

const toItem = (r: typeof reviews.$inferSelect, customer: string | null): ReviewItem => ({
  id: r.id,
  rating: r.rating,
  text: r.text,
  customer,
  conversationId: r.conversationId,
  createdAt: r.createdAt.toISOString(),
})

/**
 * Saves a review a customer gave in their chat. Without a product named, it's about their latest order: its first
 * item's product.
 */
export async function recordReview(
  db: Db,
  input: { contactId: string; conversationId?: string | null; rating: number; text?: string; productId?: string },
) {
  const [latest] = await db
    .select({ orderId: orders.id, productId: productVariants.productId })
    .from(orders)
    .leftJoin(orderItems, eq(orderItems.orderId, orders.id))
    .leftJoin(productVariants, eq(productVariants.id, orderItems.variantId))
    .where(eq(orders.contactId, input.contactId))
    .orderBy(desc(orders.createdAt))
    .limit(1)
  const [row] = await db
    .insert(reviews)
    .values({
      contactId: input.contactId,
      conversationId: input.conversationId ?? null,
      rating: Math.min(5, Math.max(1, Math.round(input.rating))),
      text: input.text?.trim() || null,
      productId: input.productId ?? latest?.productId ?? null,
      orderId: latest?.orderId ?? null,
    })
    .returning()
  return row
}

/** A product's reviews, newest first, and the average. */
export async function productReviews(db: Db, productId: string, limit = 50) {
  const rows = await db
    .select({ r: reviews, customer: contacts.name })
    .from(reviews)
    .innerJoin(contacts, eq(contacts.id, reviews.contactId))
    .where(and(eq(reviews.productId, productId), eq(reviews.hidden, false)))
    .orderBy(desc(reviews.createdAt))
    .limit(limit)
  const [avg] = await db
    .select({ average: sql<number | null>`avg(${reviews.rating})::float`, count: sql<number>`count(*)::int` })
    .from(reviews)
    .where(and(eq(reviews.productId, productId), eq(reviews.hidden, false)))
  return { items: rows.map((r) => toItem(r.r, r.customer)), average: avg?.average ?? null, count: avg?.count ?? 0 }
}

/** Good reviews the AI may quote for a product: real words from real customers, 4 stars or more, newest first. */
export async function quotableReviews(db: Db, productId: string, limit = 2) {
  return db
    .select({ rating: reviews.rating, text: reviews.text })
    .from(reviews)
    .where(
      and(
        eq(reviews.productId, productId),
        eq(reviews.hidden, false),
        gte(reviews.rating, 4),
        sql`${reviews.text} is not null`,
      ),
    )
    .orderBy(desc(reviews.createdAt))
    .limit(limit)
}

/** Stars per product for the public shop page: the average and how many, leaving out hidden reviews. */
export async function reviewSummaries(db: Db) {
  const rows = await db
    .select({
      productId: reviews.productId,
      average: sql<number>`avg(${reviews.rating})::float`,
      count: sql<number>`count(*)::int`,
    })
    .from(reviews)
    .where(and(eq(reviews.hidden, false), sql`${reviews.productId} is not null`))
    .groupBy(reviews.productId)
  return new Map(rows.map((r) => [r.productId as string, { average: r.average, count: r.count }]))
}
