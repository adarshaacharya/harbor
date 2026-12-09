import { parseCsv } from '@harbor/shared'

/** A product read from a price list, with its options. */
export type ListedProduct = {
  name: string
  category: string | null
  description: string | null
  variants: { label: string; price: number; stock: number }[]
}

/** The first number in a cell, so "Rs. 1,200" and "1200/-" are both 1200; null when there is none. */
const firstNumber = (text: string) => {
  const found = text.match(/\d[\d,]*(?:\.\d+)?/)?.[0]
  return found ? Number(found.replace(/,/g, '')) : null
}

/**
 * Products from a price-list CSV (name, option, price, stock, category, description; only name and price needed):
 * rows with the same name are one product's options. Rows without a readable price are named, never guessed.
 */
export function productsFromCsv(
  text: string,
  maxRows: number,
): { error: string } | { products: ListedProduct[]; unpriced: string[] } {
  const [header, ...body] = parseCsv(text)
  const col = (name: string) => header?.findIndex((h) => h.trim().toLowerCase() === name) ?? -1
  const at = {
    name: col('name'),
    option: col('option'),
    price: col('price'),
    stock: col('stock'),
    category: col('category'),
    description: col('description'),
  }
  if (at.name < 0 || at.price < 0)
    return { error: 'The CSV needs the columns name and price (and option, stock, category, description)' }
  const cell = (l: string[], i: number) => (i >= 0 ? (l[i] ?? '').trim() : '')
  const rows = body.filter((l) => cell(l, at.name))
  if (!rows.length) return { error: 'The file has no products' }
  if (rows.length > maxRows) return { error: `At most ${maxRows} rows at once` }
  const unpriced: string[] = []
  const byName = new Map<string, ListedProduct>()
  for (const l of rows) {
    const name = cell(l, at.name).slice(0, 200)
    const price = firstNumber(cell(l, at.price))
    if (!price || price > 10_000_000) {
      unpriced.push(name)
      continue
    }
    const product = byName.get(name.toLowerCase()) ?? {
      name,
      category: cell(l, at.category).slice(0, 60) || null,
      description: cell(l, at.description).slice(0, 2000) || null,
      variants: [],
    }
    const label = cell(l, at.option).slice(0, 80) || 'Default'
    const stock = firstNumber(cell(l, at.stock))
    if (!product.variants.some((v) => v.label.toLowerCase() === label.toLowerCase()))
      product.variants.push({ label, price, stock: stock ? Math.min(Math.floor(stock), 100_000) : 0 })
    byName.set(name.toLowerCase(), product)
  }
  return { products: [...byName.values()], unpriced }
}
