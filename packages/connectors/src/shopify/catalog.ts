import type { SheetProduct } from '@harbor/shared'
import { UNTRACKED_IN_STOCK } from '../woocommerce/catalog.ts'
import { type ShopifyStore, shopifyQuery, shopifyShop } from './api.ts'

type Variant = {
  id: string
  title: string
  price: string
  compareAtPrice: string | null
  sku: string | null
  inventoryQuantity: number | null
  inventoryPolicy: 'DENY' | 'CONTINUE'
  inventoryItem: { tracked: boolean }
  selectedOptions: { name: string; value: string }[]
}
type Product = {
  id: string
  title: string
  status: 'ACTIVE' | 'DRAFT' | 'ARCHIVED'
  description: string
  productType: string
  /** Null when the product isn't on the Online Store. */
  onlineStoreUrl: string | null
  images: { nodes: { url: string }[] }
  variants: { nodes: Variant[] }
}

const PRODUCT_FIELDS = `
  id title status description productType onlineStoreUrl
  images(first: 3) { nodes { url } }
  variants(first: 100) {
    nodes { id title price compareAtPrice sku inventoryQuantity inventoryPolicy inventoryItem { tracked } selectedOptions { name value } }
  }`

/** "gid://shopify/Product/123" → "123", the id kept on our side. */
export const shopifyId = (gid: string) => gid.split('/').pop() ?? gid

function stockOf(v: Variant) {
  if (!v.inventoryItem.tracked || v.inventoryPolicy === 'CONTINUE') return UNTRACKED_IN_STOCK
  return Math.max(0, v.inventoryQuantity ?? 0)
}

/** One Shopify product as a catalogue item, or null (with a note) when it can't be sold here. */
export function shopifyItem(p: Product, problems: string[]): SheetProduct | null {
  if (p.status !== 'ACTIVE') return null
  const variants = p.variants.nodes.flatMap((v) => {
    const price = Number(v.price)
    if (!Number.isFinite(price) || price <= 0) return []
    // A product without options has one variant called "Default Title".
    const label = v.title === 'Default Title' ? 'Default' : v.selectedOptions.map((o) => o.value).join(' / ') || v.title
    return [
      {
        externalId: shopifyId(v.id),
        label: label.slice(0, 80),
        price,
        ...(Number(v.compareAtPrice) > price ? { compareAtPrice: Number(v.compareAtPrice) } : {}),
        stock: stockOf(v),
        ...(v.sku ? { sku: v.sku.slice(0, 80) } : {}),
      },
    ]
  })
  if (variants.length === 0) {
    problems.push(`${p.title}: no variant has a price`)
    return null
  }
  return {
    externalId: shopifyId(p.id),
    name: p.title.slice(0, 200),
    description: p.description.slice(0, 2000) || undefined,
    category: p.productType.slice(0, 60) || undefined,
    imageUrls: p.images.nodes.map((i) => i.url).slice(0, 3),
    ...(p.onlineStoreUrl ? { pageUrl: p.onlineStoreUrl } : {}),
    // Labels are its option values joined with " / ", so the names read them back.
    optionNames: (p.variants.nodes[0]?.selectedOptions ?? [])
      .map((o) => o.name)
      .filter((n) => n !== 'Title')
      .slice(0, 3),
    variants,
  }
}

/** The store's active products as catalogue items, 50 a page, up to `max`. */
export async function readShopifyCatalog(store: ShopifyStore, max: number) {
  const problems: string[] = []
  const items: SheetProduct[] = []
  let after: string | null = null
  let total = 0
  do {
    const data: {
      products: { nodes: Product[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } }
    } = await shopifyQuery(
      store,
      `query($after: String) { products(first: 50, after: $after, query: "status:active") {
        nodes { ${PRODUCT_FIELDS} } pageInfo { hasNextPage endCursor } } }`,
      { after },
    )
    for (const p of data.products.nodes) {
      total++
      const item = shopifyItem(p, problems)
      if (item) items.push(item)
    }
    after = data.products.pageInfo.hasNextPage ? data.products.pageInfo.endCursor : null
  } while (after && total < max)
  return { products: items.slice(0, max), problems }
}

/** One product, fresh from the store; null when it's gone or not active. */
export async function readShopifyProduct(store: ShopifyStore, id: string) {
  const problems: string[] = []
  const data = await shopifyQuery<{ product: Product | null }>(
    store,
    `query($id: ID!) { product(id: $id) { ${PRODUCT_FIELDS} } }`,
    { id: `gid://shopify/Product/${id}` },
  )
  return { item: data.product ? shopifyItem(data.product, problems) : null, problems }
}

/** What connecting would bring in, before saving: the same shape as a sheet's preview. */
export async function previewShopifyStore(store: ShopifyStore, shopCurrency: string) {
  const [shop, count, first] = await Promise.all([
    shopifyShop(store),
    shopifyQuery<{ productsCount: { count: number } }>(
      store,
      'query { productsCount(query: "status:active") { count } }',
    ),
    readShopifyCatalog(store, 20),
  ])
  const total = count.productsCount.count
  return {
    title: shop.name,
    tabs: [],
    tab: '',
    products: total,
    variants: first.products.reduce((n, p) => n + p.variants.length, 0),
    found: [],
    sample: first.products.slice(0, 5),
    skipped: first.problems.slice(0, 20).map((reason, i) => ({ row: i + 1, reason })),
    error:
      total === 0
        ? 'The store has no active products.'
        : shop.currencyCode !== shopCurrency
          ? `The store prices in ${shop.currencyCode} and this shop in ${shopCurrency}. Its products keep ${shop.currencyCode} prices.`
          : null,
  }
}
