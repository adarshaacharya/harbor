import {
  LOW_STOCK,
  type NewProduct,
  type ProductsSummary,
  RUNS_OUT_DAYS,
  SALES_PACE_DAYS,
  type TablePage,
  type TableQuery,
} from '@harbor/shared'
import { and, desc, eq, inArray, isNotNull, or, sql } from 'drizzle-orm'
import type { Db } from './index.ts'
import { products, productVariants } from './schema.ts'
import { type FilterFields, likePattern, tableOffset, tableOrderBy, tableWhere } from './table-query.ts'

export type CatalogProduct = {
  id: string
  name: string
  description: string | null
  category: string | null
  /** Set for a service customers book: how long it takes, in minutes. */
  durationMinutes: number | null
  /** What the AI asks before booking it. */
  bookingQuestions: string[]
  /** Can be ordered when out of stock, ready this many days after. */
  preorderDays: number | null
  /** Percent of a pre-order paid first; null asks none. */
  preorderDeposit: number | null
  /** What its options are called, in order ("Colour", "Size"). */
  optionNames: string[]
  currency: string
  /** From the online store's reviews, when it has any. */
  rating: number | null
  ratingCount: number | null
  active: boolean
  images: string[]
  /** The same photos at the store's own public links (synced stores), for channels that fetch by link. */
  storePhotoLinks: string[]
  /** The product's page on the store's website, when it has one. */
  pageUrl: string | null
  /** Who the shop buys it from. */
  supplierId: string | null
  /** Products the owner says go well with it. */
  pairsWith: string[]
  /** What it is, name → value, for search and the AI. */
  details: Record<string, string>
  /** What its first photo shows, described once by the photo model. */
  looks: string | null
  variants: {
    id: string
    label: string
    sku: string | null
    price: number
    /** The price before a sale ("was"); null when not on sale. */
    compareAtPrice: number | null
    stock: number
    image: string | null
  }[]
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
    .orderBy(productVariants.createdAt, productVariants.id)
  return rows.map((p) => ({
    id: p.id,
    name: p.name,
    description: p.description,
    category: p.category,
    durationMinutes: p.durationMinutes,
    bookingQuestions: p.bookingQuestions,
    preorderDays: p.preorderDays,
    preorderDeposit: p.preorderDeposit,
    optionNames: p.optionNames,
    currency: p.currency,
    rating: p.rating,
    ratingCount: p.ratingCount,
    active: p.active,
    images: p.images,
    storePhotoLinks: p.syncState?.imageUrls ?? [],
    pageUrl: p.pageUrl,
    supplierId: p.supplierId,
    pairsWith: p.pairsWith,
    details: p.details,
    looks: p.looks,
    synced: p.sourceId !== null,
    variants: variants
      .filter((v) => v.productId === p.id)
      .map((v) => ({
        id: v.id,
        label: v.label,
        sku: v.sku,
        price: v.price,
        compareAtPrice: v.compareAtPrice,
        stock: v.stock,
        image: v.image,
      })),
  }))
}

/** A product added here (the Products page, or the Operations agent after the owner's OK), with its sizes. */
export async function createProduct(db: Db, body: NewProduct) {
  const { variants, ...product } = body
  const id = await db.transaction(async (tx) => {
    const [created] = await tx.insert(products).values(product).returning({ id: products.id })
    if (!created) throw new Error('product insert failed')
    await tx.insert(productVariants).values(variants.map((v) => ({ ...v, productId: created.id })))
    return created.id
  })
  return getProduct(db, id)
}

/** These products with their variants, in no particular order. */
export async function productsWithVariants(db: Db, ids: string[]) {
  if (!ids.length) return []
  return withVariants(db, await db.select().from(products).where(inArray(products.id, ids)))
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

/** Synced products and their variants change in the store or sheet, not here; these say which ones are synced. */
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

export const SYNCED_PRODUCT_ERROR =
  'This product comes from your store or sheet. Change it there; it syncs every 15 minutes.'

export async function getProduct(db: Db, id: string) {
  const rows = await db.select().from(products).where(eq(products.id, id))
  return (await withVariants(db, rows))[0]
}

const minPrice = sql`(select min(v.price) from product_variants v where v.product_id = ${products.id})`
const totalStock = sql`(select coalesce(sum(v.stock), 0)::int from product_variants v where v.product_id = ${products.id})`
const variantCount = sql`(select count(*)::int from product_variants v where v.product_id = ${products.id})`

/** What the Products table can filter on, by column id. */
const PRODUCT_FIELDS: FilterFields = {
  name: { variant: 'text', sql: products.name },
  category: { variant: 'text', sql: products.category },
  price: { variant: 'number', sql: minPrice },
  stock: { variant: 'number', sql: totalStock },
  variants: { variant: 'number', sql: variantCount },
  active: { variant: 'select', sql: products.active },
}
const PRODUCT_SORT = {
  name: sql`lower(${products.name})`,
  category: sql`lower(${products.category})`,
  price: minPrice,
  stock: totalStock,
  variants: variantCount,
}

/** Units of variant `v` sold over the last SALES_PACE_DAYS, in orders not cancelled. */
const soldLately = sql`(select coalesce(sum(i.quantity), 0) from order_items i join orders o on o.id = i.order_id
  where i.variant_id = v.id and o.status <> 'cancelled'
    and o.created_at > now() - make_interval(days => ${SALES_PACE_DAYS}))`

/** In stock, selling, and its stock lasts RUNS_OUT_DAYS or fewer at that pace. */
const runsOutSoon = sql`v.stock > 0 and ${soldLately} > 0
  and v.stock * ${SALES_PACE_DAYS} <= ${soldLately} * ${RUNS_OUT_DAYS}`

/**
 * One page of the Products table: search (name, description, size, SKU), column filters and sort in the database.
 * `stock` limits it to products with a size running low, sold out or running out soon at its recent pace (the tabs).
 */
export async function queryProducts(
  db: Db,
  q: TableQuery,
  scope: { stock?: 'low' | 'out' | 'soon' } = {},
): Promise<TablePage<CatalogProduct>> {
  const term = q.search ? likePattern(q.search) : null
  const where = and(
    term
      ? or(
          sql`${products.name} ilike ${term}`,
          sql`${products.description} ilike ${term}`,
          sql`exists (select 1 from product_variants v where v.product_id = ${products.id}
            and (v.label ilike ${term} or v.sku ilike ${term}))`,
        )
      : undefined,
    scope.stock === 'low'
      ? sql`${products.durationMinutes} is null and exists (select 1 from product_variants v
          where v.product_id = ${products.id} and v.stock > 0 and v.stock <= ${LOW_STOCK})`
      : scope.stock === 'out'
        ? sql`${products.durationMinutes} is null and exists (select 1 from product_variants v
            where v.product_id = ${products.id} and v.stock = 0)`
        : scope.stock === 'soon'
          ? sql`${products.durationMinutes} is null and exists (select 1 from product_variants v
              where v.product_id = ${products.id} and ${runsOutSoon})`
          : undefined,
    tableWhere(PRODUCT_FIELDS, q.filters),
  )
  const [rows, counted] = await Promise.all([
    db
      .select()
      .from(products)
      .where(where)
      .orderBy(...tableOrderBy(PRODUCT_SORT, q.sort, [desc(products.createdAt), desc(products.id)]))
      .limit(q.perPage)
      .offset(tableOffset(q)),
    db.select({ count: sql<number>`count(*)::int` }).from(products).where(where),
  ])
  return { rows: await withVariants(db, rows), rowCount: counted[0]?.count ?? 0 }
}

/**
 * How many products the shop has, and how many are for sale (not hidden), which are all the AI reads. The Products
 * page and Agents › Knowledge both count from here, so they agree.
 */
export async function catalogueCounts(db: Db) {
  const [row] = await db
    .select({
      products: sql<number>`count(*)::int`,
      forSale: sql<number>`(count(*) filter (where ${products.active}))::int`,
      withDetails: sql<number>`(count(*) filter (where ${products.active} and ${products.details} <> '{}'::jsonb))::int`,
    })
    .from(products)
  return row ?? { products: 0, forSale: 0, withDetails: 0 }
}

/**
 * The Products page's headline numbers and tab counts, over the whole catalogue. Stock counts are products (as the
 * tabs list them) and, separately, variants.
 */
export async function productsSummary(db: Db): Promise<ProductsSummary> {
  const [counts, stock] = await Promise.all([catalogueCounts(db), productsStock(db)])
  return { products: counts.products, forSale: counts.forSale, ...stock }
}

async function productsStock(db: Db) {
  type Stock = Omit<ProductsSummary, 'products' | 'forSale'>
  const { rows } = await db.execute<Stock>(sql`
    select
      count(*)::int as variants,
      coalesce(sum(v.stock), 0)::int as units,
      (count(*) filter (where v.stock > 0 and v.stock <= ${LOW_STOCK}))::int as "lowVariants",
      (count(*) filter (where v.stock = 0))::int as "outVariants",
      (count(distinct v.product_id) filter (where v.stock > 0 and v.stock <= ${LOW_STOCK}))::int as "lowProducts",
      (count(distinct v.product_id) filter (where v.stock = 0))::int as "outProducts",
      (count(distinct v.product_id) filter (where ${runsOutSoon}))::int as "soonProducts"
    -- Services (a booking length) are booked, not stocked, so they never count as low or out.
    from product_variants v join products p on p.id = v.product_id and p.duration_minutes is null`)
  return (
    rows[0] ?? {
      variants: 0,
      units: 0,
      lowVariants: 0,
      outVariants: 0,
      lowProducts: 0,
      outProducts: 0,
      soonProducts: 0,
    }
  )
}

/** What each size cost the shop, for the owner's eyes only (the customer AI never reads this). */
export async function variantCosts(db: Db, productId: string) {
  const rows = await db
    .select({ id: productVariants.id, cost: productVariants.costPrice })
    .from(productVariants)
    .where(eq(productVariants.productId, productId))
  return Object.fromEntries(rows.map((r) => [r.id, r.cost])) as Record<string, number | null>
}

/**
 * The catalogue's currency when it differs from the shop's (a store selling in USD for a shop set to NPR): what
 * the AI would otherwise mix in one message. Null when they match.
 */
export async function catalogCurrencyMismatch(db: Db, shopCurrency: string) {
  const [row] = await db
    .select({ currency: products.currency, n: sql<number>`count(*)::int` })
    .from(products)
    .where(sql`${products.currency} <> ${shopCurrency}`)
    .groupBy(products.currency)
    .orderBy(desc(sql`count(*)`))
    .limit(1)
  return row ? { shop: shopCurrency, catalogue: row.currency, products: row.n } : null
}

/** What goes with a product, for the AI to suggest: the owner's pick, or what its customers bought with it. */
export type GoesWith = { productId: string; name: string; why: 'shop’s pick' | `bought together in ${number} orders` }

/** Orders that had both before two products count as bought together; fewer is chance. */
const TOGETHER_MIN = 2
/** How far back bought-together looks. */
const TOGETHER_DAYS = 365

/** For each of these products, the others the shop's customers bought in the same order (at least twice), most first. */
export async function boughtTogether(db: Db, productIds: string[]) {
  if (!productIds.length) return []
  const { rows } = await db.execute<{ product: string; other: string; orders: number }>(sql`
    select va.product_id as product, vb.product_id as other, count(distinct a.order_id)::int as orders
    from order_items a
    join order_items b on b.order_id = a.order_id
    join product_variants va on va.id = a.variant_id
    join product_variants vb on vb.id = b.variant_id and vb.product_id <> va.product_id
    join orders o on o.id = a.order_id
    where va.product_id in (${sql.join(
      productIds.map((id) => sql`${id}::uuid`),
      sql`, `,
    )})
      and o.status <> 'cancelled'
      and o.created_at > now() - make_interval(days => ${TOGETHER_DAYS})
    group by 1, 2
    having count(distinct a.order_id) >= ${TOGETHER_MIN}
    order by 3 desc, 2`)
  return rows
}

/**
 * What goes with each of these products, at most `limit` each: the owner's own picks ("Goes well with" on the product,
 * in their order) and, when there are none, what the shop's customers most often bought in the same order over the
 * last year (at least twice). Only products shown to the AI.
 */
export async function goesWith(db: Db, productIds: string[], limit = 3): Promise<Map<string, GoesWith[]>> {
  const out = new Map<string, GoesWith[]>()
  if (!productIds.length) return out
  const own = await db
    .select({ id: products.id, pairsWith: products.pairsWith })
    .from(products)
    .where(inArray(products.id, productIds))
  const together = await boughtTogether(db, productIds)
  const wanted = [...new Set([...own.flatMap((p) => p.pairsWith), ...together.map((r) => r.other)])]
  const shown = wanted.length
    ? await db
        .select({ id: products.id, name: products.name })
        .from(products)
        .where(and(inArray(products.id, wanted), eq(products.active, true)))
    : []
  const nameOf = new Map(shown.map((p) => [p.id, p.name]))
  for (const id of productIds) {
    const picks = (own.find((p) => p.id === id)?.pairsWith ?? []).flatMap((other): GoesWith[] => {
      const name = nameOf.get(other)
      return name ? [{ productId: other, name, why: 'shop’s pick' }] : []
    })
    const bought = together
      .filter((r) => r.product === id)
      .flatMap((r): GoesWith[] => {
        const name = nameOf.get(r.other)
        return name ? [{ productId: r.other, name, why: `bought together in ${r.orders} orders` }] : []
      })
    out.set(id, (picks.length ? picks : bought).slice(0, limit))
  }
  return out
}
