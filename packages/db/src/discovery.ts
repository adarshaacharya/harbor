import {
  type DiscoveryMiss,
  type DiscoveryPage,
  type DiscoveryStats,
  type ProductFunnel,
  type ProductMustHaves,
  SALES_PACE_DAYS,
  variantOptions,
} from '@harbor/shared'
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
 * What the worker embeds for a product: its name, kind, description, option labels, details and what its photo
 * shows, as one text. Compared with
 * what was last embedded, so only a changed product costs a call.
 */
export const productSearchText = sql<string>`concat_ws('. ', ${products.name}, ${products.category}, ${products.description},
  'Options: ' || (select string_agg(distinct v.label, ', ') from product_variants v where v.product_id = ${products.id}),
  (select string_agg(d.key || ': ' || d.value, '. ') from jsonb_each_text(${products.details}) d),
  'Looks: ' || ${products.looks})`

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

/**
 * Active products matching any of the query's words: trigram on the name, or a word in its name, description, kind,
 * what its photo shows or a label. Those matching more of the words come first, so a customer's photo read as
 * "long red dress with white flowers" finds the dress that looks like it, not every red thing. What a photo shows is
 * long English prose (the photo reader writes it), so it is matched as whole words ("flowers" finds "flower"; "for"
 * neither counts nor finds "forest").
 */
async function wordMatches(db: Db, query: string, limit: number) {
  const q = query.trim()
  if (!q) return []
  const words = q
    .split(/\s+/)
    .filter((w) => w.length >= 2)
    .slice(0, 8)
  const hits = words.map((w) => {
    const p = `%${w.replace(/[%_\\]/g, '\\$&')}%`
    return sql`(p.name ilike ${p} or p.description ilike ${p} or p.category ilike ${p}
      or l.looks @@ plainto_tsquery('english', ${w})
      or exists (select 1 from product_variants v where v.product_id = p.id and v.label ilike ${p}))`
  })
  const anyWord = hits.length ? sql.join(hits, sql` or `) : sql`false`
  const matched = hits.length
    ? sql.join(
        hits.map((h) => sql`coalesce(${h}, false)::int`),
        sql` + `,
      )
    : sql`0`
  const { rows } = await db.execute<{ id: string }>(sql`
    select p.id from products p
    cross join lateral (select to_tsvector('english', coalesce(p.looks, '')) as looks) l
    where p.active and (p.name % ${q} or ${anyWord})
    order by ${matched} desc, similarity(p.name, ${q}) desc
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

/**
 * Keeps why the AI picked each product it showed as cards, on the chat's latest search: the Product finder's page
 * shows them next to what was shown.
 */
export async function noteSearchReasons(db: Db, conversationId: string, reasons: Record<string, string>) {
  if (!Object.keys(reasons).length) return
  await db.execute(sql`
    update product_searches set reasons = reasons || ${JSON.stringify(reasons)}::jsonb
    where id = (select id from product_searches where conversation_id = ${conversationId}
      and created_at > now() - interval '30 minutes' order by created_at desc limit 1)`)
}

/** The shop's product searches, newest first, each with its chat, what it showed and the order that followed. */
export async function listProductSearches(
  db: Db,
  opts: { before?: string; limit?: number } = {},
): Promise<DiscoveryPage> {
  const limit = opts.limit ?? 30
  const { rows } = await db.execute<{
    id: string
    at: string
    query: string
    must_haves: ProductMustHaves
    funnel: ProductFunnel
    missed: string | null
    agent_key: string
    shown_ids: string[]
    reasons: Record<string, string>
    conversation_id: string | null
    customer: string | null
    channel: string | null
    order_id: string | null
    order_number: number | null
    order_total: number | null
    order_currency: string | null
  }>(sql`
    select s.id, s.created_at as at, s.query, s.must_haves, s.funnel, s.missed, s.agent_key, s.shown_ids, s.reasons,
      s.conversation_id, ct.name as customer, i.channel,
      o.id as order_id, o.number as order_number, o.total::float as order_total, o.currency as order_currency
    from product_searches s
    left join conversations c on c.id = s.conversation_id
    left join contacts ct on ct.id = c.contact_id
    left join inboxes i on i.id = c.inbox_id
    left join lateral (
      select id, number, total, currency from orders
      where conversation_id = s.conversation_id and created_at >= s.created_at and status <> 'cancelled'
      order by created_at limit 1
    ) o on s.conversation_id is not null
    where ${opts.before ? sql`s.created_at < ${opts.before}` : sql`true`}
    order by s.created_at desc
    limit ${limit + 1}`)
  const page = rows.slice(0, limit)
  const ids = [...new Set(page.flatMap((r) => r.shown_ids))]
  const shown = ids.length ? await productsWithVariants(db, ids) : []
  return {
    items: page.map((r) => ({
      id: r.id,
      at: new Date(r.at).toISOString(),
      query: r.query,
      mustHaves: r.must_haves,
      funnel: r.funnel,
      missed: r.missed,
      agentKey: r.agent_key,
      chat: r.conversation_id ? { id: r.conversation_id, customer: r.customer, channel: r.channel } : null,
      shown: r.shown_ids.flatMap((id) => {
        const p = shown.find((x) => x.id === id)
        if (!p) return []
        const prices = p.variants.map((v) => v.price)
        return [
          {
            id,
            name: p.name,
            price: prices.length ? Math.min(...prices) : null,
            currency: p.currency,
            image: p.images[0] ?? null,
            why: r.reasons[id] ?? null,
          },
        ]
      }),
      order:
        r.order_id && r.order_number !== null
          ? { id: r.order_id, number: r.order_number, total: r.order_total ?? 0, currency: r.order_currency ?? '' }
          : null,
    })),
    next: rows.length > limit ? (page.at(-1)?.at ? new Date(page.at(-1)?.at ?? '').toISOString() : null) : null,
  }
}

/** The last 7 days of product searches: how many, how many found a fit, and the orders that followed. */
export async function discoveryStats(db: Db): Promise<DiscoveryStats> {
  const { rows } = await db.execute<{
    searches: number
    chats: number
    found: number
    ordered: number
    total: number
    currency: string | null
  }>(sql`
    with s as (select * from product_searches where created_at > now() - interval '7 days'),
    o as (
      select distinct on (o.id) o.id, o.total, o.currency from s
      join orders o on o.conversation_id = s.conversation_id and o.created_at >= s.created_at and o.status <> 'cancelled'
    )
    select (select count(*) from s)::int as searches,
      (select count(distinct conversation_id) from s)::int as chats,
      (select count(*) from s where (funnel->>'shown')::int > 0)::int as found,
      (select count(*) from o)::int as ordered,
      (select coalesce(sum(total), 0) from o)::float as total,
      (select currency from o limit 1) as currency`)
  const r = rows[0]
  const { rows: shop } = await db.execute<{ currency: string }>(sql`select currency from workspace_settings limit 1`)
  return {
    searches: r?.searches ?? 0,
    chats: r?.chats ?? 0,
    found: r?.found ?? 0,
    ordered: r?.ordered ?? 0,
    orderedTotal: r?.total ?? 0,
    currency: r?.currency ?? shop[0]?.currency ?? '',
  }
}

/** What customers wanted in the last 30 days that nothing fit, most asked first. */
export async function discoveryMisses(db: Db): Promise<DiscoveryMiss[]> {
  const { rows } = await db.execute<{ query: string; times: number; why: string | null; last: string }>(sql`
    select lower(query) as query, count(*)::int as times, (array_agg(missed order by created_at desc))[1] as why,
      max(created_at) as last
    from product_searches
    where created_at > now() - interval '30 days' and (funnel->>'shown')::int = 0
    group by lower(query)
    order by times desc, last desc
    limit 50`)
  return rows.map((r) => ({ ...r, last: new Date(r.last).toISOString() }))
}
