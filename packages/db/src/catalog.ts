import { and, desc, eq, inArray, isNotNull, sql } from 'drizzle-orm'
import type { Db } from './index.ts'
import { products, productVariants } from './schema.ts'

export type CatalogProduct = {
  id: string
  name: string
  description: string | null
  category: string | null
  currency: string
  active: boolean
  images: string[]
  variants: { id: string; label: string; sku: string | null; price: number; stock: number }[]
  synced: boolean
}

async function withVariants(db: Db, rows: (typeof products.$inferSelect)[]): Promise<CatalogProduct[]> {
  if (rows.length === 0) return []
  const variants = await db
    .select()
    .from(productVariants)
    .where(
      inArray(
        productVariants.productId,
        rows.map((r) => r.id),
      ),
    )
    .orderBy(productVariants.createdAt)
  return rows.map((p) => ({
    id: p.id,
    name: p.name,
    description: p.description,
    category: p.category,
    currency: p.currency,
    active: p.active,
    images: p.images,
    synced: p.sourceId !== null,
    variants: variants
      .filter((v) => v.productId === p.id)
      .map((v) => ({ id: v.id, label: v.label, sku: v.sku, price: v.price, stock: v.stock })),
  }))
}

export async function listProducts(db: Db, limit = 2000) {
  const rows = await db.select().from(products).orderBy(desc(products.createdAt)).limit(limit)
  return withVariants(db, rows)
}

/**
 * Fuzzy search over active products: trigram similarity on the name, plus substring match on
 * name, description and variant labels, so "red kurta xl" finds "Kurta Set" with variant "Red / XL".
 */
export async function searchProducts(db: Db, query: string, limit = 5) {
  const q = query.trim()
  if (!q) return []
  const words = q
    .split(/\s+/)
    .filter((w) => w.length >= 2)
    .slice(0, 8)
  const patterns = words.map((w) => `%${w.replace(/[%_\\]/g, '\\$&')}%`)

  const anyWord = patterns.length
    ? sql.join(
        patterns.map(
          (p) => sql`(${products.name} ilike ${p} or ${products.description} ilike ${p}
            or exists (select 1 from ${productVariants} v where v.product_id = ${products.id} and v.label ilike ${p}))`,
        ),
        sql` or `,
      )
    : sql`false`

  const rows = await db
    .select()
    .from(products)
    .where(sql`${products.active} and (${products.name} % ${q} or ${anyWord})`)
    .orderBy(sql`similarity(${products.name}, ${q}) desc`)
    .limit(limit)
  return withVariants(db, rows)
}

/** Synced products and their variants change in the sheet, not here; these say which ones are synced. */
export async function isSyncedProduct(db: Db, productId: string) {
  const [row] = await db.select({ sourceId: products.sourceId }).from(products).where(eq(products.id, productId))
  return Boolean(row?.sourceId)
}

export async function syncedVariantIds(db: Db, variantIds: string[]) {
  if (variantIds.length === 0) return new Set<string>()
  const rows = await db
    .select({ id: productVariants.id })
    .from(productVariants)
    .innerJoin(products, eq(products.id, productVariants.productId))
    .where(and(inArray(productVariants.id, variantIds), isNotNull(products.sourceId)))
  return new Set(rows.map((r) => r.id))
}

export const SYNCED_PRODUCT_ERROR = 'This product comes from your sheet. Change it there; it syncs every 15 minutes.'

export async function getProduct(db: Db, id: string) {
  const rows = await db.select().from(products).where(eq(products.id, id))
  return (await withVariants(db, rows))[0]
}
