import type { SalePageItem } from '@harbor/shared'
import { and, desc, eq, ne, sql } from 'drizzle-orm'
import type { Db } from './index.ts'
import { orders, salePages } from './schema.ts'

export type SalePage = typeof salePages.$inferSelect

/** A title as its part of the address: "Dashain Sale!" → "dashain-sale". */
export const saleSlug = (title: string) =>
  title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'sale'

/** The shop's sale pages, newest first, with the orders placed with each page's code. */
export async function listSalePages(db: Db): Promise<SalePageItem[]> {
  const rows = await db.select().from(salePages).orderBy(desc(salePages.createdAt))
  const sold = await db
    .select({
      code: orders.discountCode,
      orders: sql<number>`count(*)::int`,
      sales: sql<number>`coalesce(sum(${orders.total}), 0)::float`,
    })
    .from(orders)
    .where(and(sql`${orders.discountCode} is not null`, ne(orders.status, 'cancelled')))
    .groupBy(orders.discountCode)
  const byCode = new Map(sold.map((s) => [s.code, s]))
  return rows.map((r) => ({
    id: r.id,
    slug: r.slug,
    title: r.title,
    intro: r.intro,
    products: r.productIds.length,
    code: r.code,
    endsAt: r.endsAt?.toISOString() ?? null,
    opens: r.opens,
    orders: r.code ? (byCode.get(r.code)?.orders ?? 0) : null,
    sales: r.code ? (byCode.get(r.code)?.sales ?? 0) : null,
  }))
}

export async function salePageBySlug(db: Db, slug: string) {
  const [row] = await db.select().from(salePages).where(eq(salePages.slug, slug))
  return row ?? null
}

/** Makes the page, or replaces the one at the same address. */
export async function saveSalePage(
  db: Db,
  page: Pick<SalePage, 'slug' | 'title' | 'intro' | 'productIds' | 'code' | 'endsAt'>,
) {
  const [row] = await db
    .insert(salePages)
    .values(page)
    .onConflictDoUpdate({
      target: [salePages.shopId, salePages.slug],
      set: { ...page, updatedAt: new Date() },
    })
    .returning()
  if (!row) throw new Error('Sale page not saved')
  return row
}

export async function deleteSalePage(db: Db, id: string) {
  const [row] = await db.delete(salePages).where(eq(salePages.id, id)).returning({ id: salePages.id })
  return Boolean(row)
}

export async function countSalePageOpen(db: Db, id: string) {
  await db
    .update(salePages)
    .set({ opens: sql`${salePages.opens} + 1` })
    .where(eq(salePages.id, id))
}
