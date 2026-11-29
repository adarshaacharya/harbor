import { type ProductFunnel, type ProductMustHaves, SALES_PACE_DAYS, variantOptions } from '@omni/shared'
import { inArray, sql } from 'drizzle-orm'
import { fuseRanked, MIN_SIMILARITY, type QueryVector, vectorLiteral } from './ai.ts'
import { type CatalogProduct, productsWithVariants } from './catalog.ts'
import type { Db } from './index.ts'
import { productSearches, products } from './schema.ts'

/** How the AI may order what fits: by how well it matches, newest, best selling lately, or price. */
export const PRODUCT_SORTS = ['best', 'newest', 'best-selling', 'price-low', 'price-high'] as const
export type ProductSort = (typeof PRODUCT_SORTS)[number]

/** Candidates taken from each of words and meaning before the must-haves are applied. */
const CANDIDATES = 60

/**
 * What the worker embeds for a product: its name, kind, description and option labels, as one text. Compared with
 * what was last embedded, so only a changed product costs a call.
 */
export const productSearchText = sql<string>`concat_ws('. ', ${products.name}, ${products.category}, ${products.description},
  'Options: ' || (select string_agg(distinct v.label, ', ') from product_variants v where v.product_id = ${products.id}))`

type Variant = CatalogProduct['variants'][number]
const lower = (s: string) => s.trim().toLowerCase()

/** Whether a variant has the options asked for: by the product's option names, else in its label's words. */
function hasOptions(product: CatalogProduct, variant: Variant, wanted: Record<string, string>) {
  const named = variantOptions(product.optionNames, variant.label)
  const byName = new Map(Object.entries(named).map(([k, v]) => [lower(k), lower(v)]))
  const words = new Set(lower(variant.label).split(/[\s/,|-]+/))
  return Object.entries(wanted).every(([name, value]) => {
    const want = lower(value)
    const have = byName.get(lower(name))
    return have !== undefined ? have === want : words.has(want) || lower(variant.label).includes(want)
  })
}

/** The must-haves one variant meets; `skip` leaves one out, to find which emptied a search. */
function variantFits(product: CatalogProduct, variant: Variant, must: ProductMustHaves, skip?: keyof ProductMustHaves) {
  if (skip !== 'maxPrice' && must.maxPrice !== undefined && variant.price > must.maxPrice) return false
  if (skip !== 'minPrice' && must.minPrice !== undefined && variant.price < must.minPrice) return false
  // A service can't run out; a pre-order product can still be ordered.
  const orderable = Boolean(product.durationMinutes) || variant.stock > 0 || product.preorderDays !== null
  if (skip !== 'inStock' && must.inStock !== false && !orderable) return false
  if (skip !== 'options' && must.options && !hasOptions(product, variant, must.options)) return false
  return true
}

const inCategory = (product: CatalogProduct, category?: string) =>
  !category || lower(product.category ?? '').includes(lower(category)) || lower(product.name).includes(lower(category))

/** The product with only the variants that meet every must-have; undefined when none do. */
function fitting(product: CatalogProduct, must: ProductMustHaves, skip?: keyof ProductMustHaves) {
  if (skip !== 'category' && !inCategory(product, must.category)) return undefined
  const variants = product.variants.filter((v) => variantFits(product, v, must, skip))
  return variants.length ? { ...product, variants } : undefined
}

/** The first must-have one product fails, in plain words; undefined when it fits. */
function whyNot(product: CatalogProduct, must: ProductMustHaves) {
  if (fitting(product, must)) return undefined
  const keys: (keyof ProductMustHaves)[] = ['inStock', 'maxPrice', 'options', 'minPrice', 'category']
  const fails = keys.filter((k) => must[k] !== undefined || k === 'inStock').find((k) => fitting(product, must, k))
  const what: Record<keyof ProductMustHaves, string> = {
    inStock: 'is out of stock',
    maxPrice: 'is over the budget',
    minPrice: 'is under the price asked for',
    options: `isn’t in ${Object.values(must.options ?? {}).join(', ')}`,
    category: `isn’t a ${must.category ?? ''}`,
  }
  return fails ? what[fails] : 'doesn’t fit what was asked'
}

/** In plain words, which must-have left nothing, and the nearest that fits the rest. */
function whatMissed(candidates: CatalogProduct[], must: ProductMustHaves, currency: string) {
  const money = (n: number) => `${currency} ${n.toLocaleString('en')}`
  const without = (skip: keyof ProductMustHaves) =>
    candidates.flatMap((p) => {
      const f = fitting(p, must, skip)
      return f ? [f] : []
    })
  if (must.maxPrice !== undefined) {
    const over = without('maxPrice')
    const cheapest = Math.min(...over.flatMap((p) => p.variants.map((v) => v.price)))
    if (over.length)
      return `nothing at ${money(must.maxPrice)} or less; the lowest that fits the rest is ${money(cheapest)}`
  }
  if (must.options && without('options').length)
    return `none in ${Object.values(must.options).join(', ')}; ${without('options').length} in other options`
  if (must.inStock !== false && without('inStock').length) return 'what fits is out of stock'
  if (must.category && without('category').length) return `nothing in “${must.category}”`
  if (must.minPrice !== undefined && without('minPrice').length) return `nothing above ${money(must.minPrice)}`
  return null
}

export type FoundProducts = {
  products: CatalogProduct[]
  funnel: ProductFunnel
  /**
   * In plain words: when nothing fit, the must-have that emptied it and the nearest; when the closest match was left
   * out, why.
   */
  missed: string | null
}

/**
 * Discovery's search (Manifest's Formulate → Retrieve): candidates by the query's words and, when the shop has a Search
 * model, by meaning, fused by rank; then only products with a variant meeting every must-have, with only those
 * variants. Nothing outside the must-haves is returned, whatever the model would have picked. Sorted as asked; the
 * funnel says how many were left at each step.
 */
export async function findProducts(
  db: Db,
  input: {
    query: string
    must?: ProductMustHaves
    near?: QueryVector
    sort?: ProductSort
    exclude?: string[]
    limit?: number
  },
): Promise<FoundProducts> {
  const must = input.must ?? {}
  const limit = input.limit ?? 5
  const [{ active = 0 } = {}] = (
    await db.execute<{ active: number }>(sql`select count(*)::int as active from products where active`)
  ).rows
  const byWords = await wordMatches(db, input.query, CANDIDATES)
  const byMeaning = input.near ? await meaningMatches(db, input.near, CANDIDATES) : []
  const ids = fuseRanked([byMeaning, byWords], (r) => r.id, CANDIDATES * 2).map((r) => r.item.id)
  const skip = new Set(input.exclude ?? [])
  const rows = ids.length ? await productsWithVariants(db, ids) : []
  // Kept in the fused order: the best match first.
  const candidates = ids.filter((id) => !skip.has(id)).flatMap((id) => rows.filter((r) => r.id === id && r.active))
  const fit = candidates.flatMap((p) => {
    const f = fitting(p, must)
    return f ? [f] : []
  })
  const sorted = await sortFit(db, fit, input.sort ?? 'best')
  const shown = sorted.slice(0, limit)
  return {
    products: shown,
    funnel: { active, matched: candidates.length, fit: fit.length, shown: shown.length },
    missed: !candidates.length
      ? null
      : fit.length
        ? closestLeftOut(candidates[0], must)
        : whatMissed(candidates, must, candidates[0]?.currency ?? ''),
  }
}

/** When the closest match was left out, why: the customer may have meant exactly that one. */
function closestLeftOut(closest: CatalogProduct | undefined, must: ProductMustHaves) {
  const why = closest && whyNot(closest, must)
  return closest && why ? `the closest match, “${closest.name}”, ${why}` : null
}

async function sortFit(db: Db, fit: CatalogProduct[], sort: ProductSort) {
  const low = (p: CatalogProduct) => Math.min(...p.variants.map((v) => v.price))
  if (sort === 'price-low') return [...fit].sort((a, b) => low(a) - low(b))
  if (sort === 'price-high') return [...fit].sort((a, b) => low(b) - low(a))
  if (sort === 'best' || !fit.length) return fit
  const ids = fit.map((p) => p.id)
  if (sort === 'newest') {
    const made = await db
      .select({ id: products.id, at: products.createdAt })
      .from(products)
      .where(inArray(products.id, ids))
    const at = new Map(made.map((r) => [r.id, r.at.getTime()]))
    return [...fit].sort((a, b) => (at.get(b.id) ?? 0) - (at.get(a.id) ?? 0))
  }
  const { rows } = await db.execute<{ id: string; sold: number }>(sql`
    select v.product_id as id, coalesce(sum(i.quantity), 0)::int as sold
    from product_variants v
    join order_items i on i.variant_id = v.id
    join orders o on o.id = i.order_id and o.status <> 'cancelled' and o.created_at > now() - make_interval(days => ${SALES_PACE_DAYS})
    where v.product_id in ${ids}
    group by v.product_id`)
  const sold = new Map(rows.map((r) => [r.id, r.sold]))
  return [...fit].sort((a, b) => (sold.get(b.id) ?? 0) - (sold.get(a.id) ?? 0))
}

/** Active products matching any of the query's words: trigram on the name, or a word in name, description or a label. */
async function wordMatches(db: Db, query: string, limit: number) {
  const q = query.trim()
  if (!q) return []
  const patterns = q
    .split(/\s+/)
    .filter((w) => w.length >= 2)
    .slice(0, 8)
    .map((w) => `%${w.replace(/[%_\\]/g, '\\$&')}%`)
  const anyWord = patterns.length
    ? sql.join(
        patterns.map(
          (p) => sql`(p.name ilike ${p} or p.description ilike ${p} or p.category ilike ${p}
            or exists (select 1 from product_variants v where v.product_id = p.id and v.label ilike ${p}))`,
        ),
        sql` or `,
      )
    : sql`false`
  const { rows } = await db.execute<{ id: string }>(sql`
    select p.id from products p
    where p.active and (p.name % ${q} or ${anyWord})
    order by similarity(p.name, ${q}) desc
    limit ${limit}`)
  return rows
}

/** Active products close in meaning to the query, closest first. */
async function meaningMatches(db: Db, near: QueryVector, limit: number) {
  const vec = vectorLiteral(near.values)
  const { rows } = await db.execute<{ id: string }>(sql`
    select id from products
    where active and embedding_model = ${near.model} and 1 - (embedding <=> ${vec}::vector) > ${MIN_SIMILARITY}
    order by embedding <=> ${vec}::vector
    limit ${limit}`)
  return rows
}

/** Keeps a search for the Product finder's page: what was asked, the must-haves, the funnel and what was shown. */
export async function recordProductSearch(
  db: Db,
  values: {
    conversationId?: string | null
    agentKey: string
    query: string
    must: ProductMustHaves
    found: FoundProducts
  },
) {
  await db.insert(productSearches).values({
    conversationId: values.conversationId ?? null,
    agentKey: values.agentKey,
    query: values.query.slice(0, 300),
    mustHaves: values.must,
    funnel: values.found.funnel,
    shownIds: values.found.products.map((p) => p.id),
    missed: values.found.missed,
  })
}
