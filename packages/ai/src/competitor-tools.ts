import { fetchPublic, UnsafeUrlError } from '@harbor/connectors'
import { competitorSnapshots, eq, getDb } from '@harbor/db'
import { createTool } from '@mastra/core/tools'
import { z } from 'zod'

/** Catalogues are read up to this size, and this many products kept: enough for a small competitor. */
const MAX_BYTES = 3 * 1024 * 1024
const MAX_PRODUCTS = 250

type Listed = { name: string; price: number | null; inStock: boolean; url: string }

// Shopify serves every store's catalogue at /products.json; WooCommerce's Store API at /wp-json/wc/store/v1/products.
const shopify = z.object({
  products: z.array(
    z.object({
      title: z.string(),
      handle: z.string(),
      variants: z.array(z.object({ price: z.string(), available: z.boolean().optional() })),
    }),
  ),
})
const woo = z.array(
  z.object({
    name: z.string(),
    permalink: z.string(),
    is_in_stock: z.boolean().optional(),
    prices: z.object({ price: z.string(), currency_minor_unit: z.number() }).optional(),
  }),
)

async function json(url: string) {
  const { res, bytes } = await fetchPublic(url, MAX_BYTES, 'application/json')
  if (!res.ok || !bytes) return undefined
  try {
    return JSON.parse(Buffer.from(bytes).toString('utf8')) as unknown
  } catch {
    return undefined
  }
}

/** A competitor's public catalogue, from whichever store it runs; undefined when it has neither. */
async function readCatalogue(origin: string): Promise<Listed[] | undefined> {
  const s = shopify.safeParse(await json(`${origin}/products.json?limit=${MAX_PRODUCTS}`))
  if (s.success) {
    return s.data.products.map((p) => ({
      name: p.title,
      price: p.variants.length ? Math.min(...p.variants.map((v) => Number(v.price))) : null,
      inStock: p.variants.some((v) => v.available !== false),
      url: `${origin}/products/${p.handle}`,
    }))
  }
  const w = woo.safeParse(await json(`${origin}/wp-json/wc/store/v1/products?per_page=100`))
  if (w.success) {
    return w.data.map((p) => ({
      name: p.name,
      price: p.prices ? Number(p.prices.price) / 10 ** p.prices.currency_minor_unit : null,
      inStock: p.is_in_stock !== false,
      url: p.permalink,
    }))
  }
  return undefined
}

/** What changed between two looks at a catalogue, worked out in code so the digest only reports facts. */
export function catalogueChanges(before: Listed[], after: Listed[]) {
  const was = new Map(before.map((p) => [p.url, p]))
  const now = new Set(after.map((p) => p.url))
  return {
    added: after.filter((p) => !was.has(p.url)).map((p) => ({ name: p.name, price: p.price })),
    removed: before.filter((p) => !now.has(p.url)).map((p) => p.name),
    prices: after.flatMap((p) => {
      const old = was.get(p.url)
      return old && old.price !== null && p.price !== null && old.price !== p.price
        ? [{ name: p.name, was: old.price, now: p.price }]
        : []
    }),
    soldOut: after.filter((p) => was.get(p.url)?.inStock && !p.inStock).map((p) => p.name),
    backInStock: after.filter((p) => was.get(p.url)?.inStock === false && p.inStock).map((p) => p.name),
  }
}

/**
 * A competitor's public catalogue, and what changed since the last look (StoreClaw's competitor watch). Only public
 * internet addresses are read, so a site can't be used to reach the shop's own network.
 */
const readCompetitor = createTool({
  id: 'read-competitor',
  description:
    'Read a competitor’s public online catalogue (Shopify or WooCommerce) by its website address, and what changed ' +
    'since you last read it: new products, price changes, sold out, back in stock. The first read only records it.',
  inputSchema: z.object({
    website: z.string().trim().min(4).max(200).describe('e.g. "rival.com" or its full address'),
  }),
  execute: async ({ website }) => {
    let origin: string
    try {
      origin = new URL(/^https?:\/\//.test(website) ? website : `https://${website}`).origin
    } catch {
      return { ok: false, error: 'That isn’t a website address' }
    }
    let products: Listed[] | undefined
    try {
      products = await readCatalogue(origin)
    } catch (err) {
      if (err instanceof UnsafeUrlError) return { ok: false, error: err.message }
      return { ok: false, error: 'The site didn’t answer' }
    }
    if (!products)
      return { ok: false, error: 'No public catalogue found there (only Shopify and WooCommerce stores work)' }
    products = products.slice(0, MAX_PRODUCTS)
    const db = getDb()
    const [last] = await db.select().from(competitorSnapshots).where(eq(competitorSnapshots.site, origin))
    await db
      .insert(competitorSnapshots)
      .values({ site: origin, products })
      .onConflictDoUpdate({
        target: [competitorSnapshots.shopId, competitorSnapshots.site],
        set: { products, seenAt: new Date() },
      })
    return {
      ok: true,
      site: origin,
      products: products.length,
      ...(last
        ? { since: last.seenAt.toISOString(), changes: catalogueChanges(last.products, products) }
        : { note: 'First look: recorded, so the next read can say what changed.' }),
    }
  },
})

/** Watching competitors' public catalogues: for routines and the owner's agents. */
export const competitorTools = { readCompetitor }
