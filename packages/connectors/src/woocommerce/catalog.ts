import type { SheetProduct } from '@harbor/shared'
import { ConnectorProblem } from '../errors.ts'
import { type WooStore, wooFetch } from './api.ts'

type WooImage = { src: string }
type WooProduct = {
  id: number
  name: string
  type: string
  status: string
  /** The product's page on the store. */
  permalink?: string
  description: string
  short_description: string
  sku: string
  price: string
  regular_price: string
  manage_stock: boolean
  stock_quantity: number | null
  stock_status: string
  categories: { name: string }[]
  images: WooImage[]
  average_rating: string
  rating_count: number
}
type WooVariation = {
  id: number
  sku: string
  price: string
  regular_price: string
  manage_stock: boolean | 'parent'
  stock_quantity: number | null
  stock_status: string
  attributes: { name: string; option: string }[]
}

/** Stock the store doesn't count but marks "in stock" shows as this many, so the AI can still sell it. */
export const UNTRACKED_IN_STOCK = 99

/** HTML from the store's editor as plain text. */
const plain = (html: string) =>
  html
    .replace(/<br\s*\/?>|<\/p>|<\/li>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#8217;|&rsquo;/g, '’')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

/** "Red", but "Logo: Yes" where the option alone says nothing. */
const optionLabel = (a: { name: string; option: string }) =>
  /^(yes|no|true|false|on|off)$/i.test(a.option.trim()) ? `${a.name}: ${a.option}` : a.option

/** The currency the store prices in (WooCommerce → Settings → General). */
export async function wooCurrency(store: WooStore) {
  const { data } = await wooFetch<{ code: string }>(store, 'data/currencies/current')
  return data.code.toUpperCase()
}

const priceOf = (p: { price: string; regular_price: string }) => Number(p.price || p.regular_price)
/** WooCommerce's regular price while a sale price applies: the "was" price. */
const wasOf = (p: { price: string; regular_price: string }) => {
  const was = Number(p.regular_price)
  return Number.isFinite(was) && was > priceOf(p) ? { compareAtPrice: was } : {}
}
function stockOf(p: { manage_stock: boolean | 'parent'; stock_quantity: number | null; stock_status: string }) {
  if (p.manage_stock === true && p.stock_quantity != null) return Math.max(0, p.stock_quantity)
  return p.stock_status === 'instock' || p.stock_status === 'onbackorder' ? UNTRACKED_IN_STOCK : 0
}

/** Every page of a list endpoint (100 a page), up to `max` items. */
async function all<T>(store: WooStore, path: string, max: number) {
  const items: T[] = []
  for (let page = 1; items.length < max; page++) {
    const join = path.includes('?') ? '&' : '?'
    const { data, totalPages } = await wooFetch<T[]>(store, `${path}${join}per_page=100&page=${page}`)
    items.push(...data)
    if (page >= totalPages || data.length === 0) break
  }
  return items.slice(0, max)
}

/** One store product as a catalogue item, or null (with a note) when it can't be sold here. */
async function toItem(store: WooStore, p: WooProduct, problems: string[]): Promise<SheetProduct | null> {
  const base = {
    externalId: String(p.id),
    name: p.name.slice(0, 200),
    description: plain(p.short_description || p.description).slice(0, 2000) || undefined,
    category: p.categories[0]?.name.slice(0, 60),
    imageUrls: p.images.map((i) => i.src).slice(0, 3),
    ...(p.permalink ? { pageUrl: p.permalink } : {}),
    ...(p.rating_count > 0
      ? { rating: { average: Math.round(Number(p.average_rating) * 10) / 10, count: p.rating_count } }
      : {}),
  }
  if (p.type === 'variable') {
    const variations = await all<WooVariation>(store, `products/${p.id}/variations`, 100)
    const variants = variations.flatMap((v) => {
      const price = priceOf(v)
      if (!Number.isFinite(price) || price <= 0) return []
      return [
        {
          externalId: String(v.id),
          label: (v.attributes.map(optionLabel).join(' / ') || 'Default').slice(0, 80),
          price,
          ...wasOf(v),
          stock: stockOf(
            v.manage_stock === 'parent' ? { ...v, manage_stock: p.manage_stock, stock_quantity: p.stock_quantity } : v,
          ),
          ...(v.sku ? { sku: v.sku.slice(0, 80) } : {}),
        },
      ]
    })
    if (variants.length === 0) {
      problems.push(`${p.name}: no variation has a price`)
      return null
    }
    return { ...base, optionNames: (variations[0]?.attributes ?? []).map((a) => a.name).slice(0, 3), variants }
  }
  if (p.type === 'simple') {
    const price = priceOf(p)
    if (!Number.isFinite(price) || price <= 0) {
      problems.push(`${p.name}: no price`)
      return null
    }
    return {
      ...base,
      variants: [
        {
          externalId: String(p.id),
          label: 'Default',
          price,
          ...wasOf(p),
          stock: stockOf(p),
          ...(p.sku ? { sku: p.sku.slice(0, 80) } : {}),
        },
      ],
    }
  }
  problems.push(`${p.name}: ${p.type} products aren’t synced`)
  return null
}

/**
 * The store's published products as catalogue items, keyed by WooCommerce ids: a simple product is one "Default"
 * size, a variable one has a size per variation ("Red / XL"). Products without a price are left out with a note.
 */
export async function readWooCatalog(store: WooStore, max: number) {
  const problems: string[] = []
  const list = await all<WooProduct>(store, 'products?status=publish', max)
  const items: SheetProduct[] = []
  for (const p of list) {
    const item = await toItem(store, p, problems)
    if (item) items.push(item)
  }
  return { products: items, problems }
}

/** What a store holds, before connecting it: the product count and the first few as they will be added. */
export async function previewWooStore(store: WooStore, shopCurrency: string) {
  const { total } = await wooFetch<unknown[]>(store, 'products?status=publish&per_page=1')
  const first = await readWooCatalog(store, 20)
  const currency = await wooCurrency(store)
  return {
    title: new URL(store.url.startsWith('http') ? store.url : `https://${store.url}`).hostname,
    tabs: [],
    tab: '',
    products: total,
    variants: first.products.reduce((n, p) => n + p.variants.length, 0),
    found: [],
    sample: first.products.slice(0, 5),
    skipped: first.problems.slice(0, 20).map((reason, i) => ({ row: i + 1, reason })),
    error:
      total === 0
        ? 'The store has no published products.'
        : currency !== shopCurrency
          ? `The store prices in ${currency} and this shop in ${shopCurrency}. Its products keep ${currency} prices.`
          : null,
  }
}

/** One product, fresh from the store; null when it's gone, unpublished or can't be sold here. */
export async function readWooProduct(store: WooStore, id: string) {
  const problems: string[] = []
  try {
    const { data } = await wooFetch<WooProduct>(store, `products/${encodeURIComponent(id)}`)
    if (data.status !== 'publish') return { item: null, problems }
    return { item: await toItem(store, data, problems), problems }
  } catch (err) {
    if (err instanceof ConnectorProblem && (err.status === 404 || err.status === 410)) return { item: null, problems }
    throw err
  }
}
