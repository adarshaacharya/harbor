import { type ImportProductsBody, MAX_IMPORT_PRODUCTS } from '@omni/shared'

/** RFC 4180 CSV: quoted fields, doubled quotes, commas and line breaks inside quotes. Also reads semicolons. */
export function parseCsv(text: string): string[][] {
  const clean = text.replace(/^﻿/, '')
  const firstLine = clean.slice(0, clean.indexOf('\n') >>> 0)
  // Excel in many countries saves "CSV" with semicolons.
  const sep = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ';' : ','
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i]
    if (quoted) {
      if (ch === '"' && clean[i + 1] === '"') {
        cell += '"'
        i++
      } else if (ch === '"') quoted = false
      else cell += ch
    } else if (ch === '"') quoted = true
    else if (ch === sep) {
      row.push(cell)
      cell = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && clean[i + 1] === '\n') i++
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else cell += ch
  }
  if (cell || row.length) rows.push([...row, cell])
  return rows.filter((r) => r.some((c) => c.trim()))
}

/** The column names shops actually use, in English and the common short forms. */
const COLUMNS = {
  name: /^(product|product name|name|title|item|item name)$/,
  variant: /^(variant|size|option|colou?r|type)$/,
  price: /^(price|rate|mrp|selling price|amount|cost)$/,
  stock: /^(stock|qty|quantity|in stock|inventory|available)$/,
  sku: /^(sku|code|item code|barcode)$/,
  description: /^(description|details|about)$/,
  category: /^(category|collection|group)$/,
  photo: /^(photo|image|picture|image url|photo url|image link|photo link|images|photos)$/,
} as const
type Column = keyof typeof COLUMNS

/** "Rs 2,400", "2400.50" → a number; null when there are no digits. */
const toNumber = (raw: string) => {
  const digits = raw.replace(/[^\d.-]/g, '').replace(/^\.+|\.+$/g, '')
  const n = Number(digits)
  return /\d/.test(digits) && Number.isFinite(n) ? n : null
}

export type SheetResult = {
  products: ImportProductsBody['products']
  /** Columns found, by what they hold. */
  found: Column[]
  /** Rows left out, with why, for the preview. */
  skipped: { row: number; reason: string }[]
  error?: string
}

/** Reads a products sheet: one row per product, or one per variant with the same name repeated. */
export function readProducts(text: string): SheetResult {
  const [header, ...rows] = parseCsv(text)
  if (!header) return { products: [], found: [], skipped: [], error: 'The file is empty.' }
  const index = {} as Partial<Record<Column, number>>
  header.forEach((h, i) => {
    const key = h.trim().toLowerCase()
    const column = (Object.keys(COLUMNS) as Column[]).find((c) => COLUMNS[c].test(key) && index[c] === undefined)
    if (column) index[column] = i
  })
  if (index.name === undefined || index.price === undefined) {
    return { products: [], found: [], skipped: [], error: 'Add a “name” and a “price” column.' }
  }
  const at = (r: string[], c: Column) => (index[c] === undefined ? '' : (r[index[c]] ?? '').trim())
  const byName = new Map<string, ImportProductsBody['products'][number]>()
  const skipped: SheetResult['skipped'] = []
  for (const [i, r] of rows.entries()) {
    const name = at(r, 'name')
    const price = toNumber(at(r, 'price'))
    if (!name) {
      skipped.push({ row: i + 2, reason: 'No name' })
      continue
    }
    if (price === null || price < 0) {
      skipped.push({ row: i + 2, reason: 'No price' })
      continue
    }
    const stock = Math.max(0, Math.round(toNumber(at(r, 'stock')) ?? 0))
    const variant = { label: at(r, 'variant') || 'Default', price, stock, ...(at(r, 'sku') && { sku: at(r, 'sku') }) }
    const photos = at(r, 'photo')
      .split(/[\s,|]+/)
      .filter((u) => /^https?:\/\//.test(u))
    const key = name.toLowerCase()
    const known = byName.get(key)
    if (known) {
      known.variants.push(variant)
      known.imageUrls = [...new Set([...(known.imageUrls ?? []), ...photos])].slice(0, 3)
      continue
    }
    byName.set(key, {
      name: name.slice(0, 200),
      ...(at(r, 'description') && { description: at(r, 'description').slice(0, 2000) }),
      ...(at(r, 'category') && { category: at(r, 'category').slice(0, 60) }),
      imageUrls: photos.slice(0, 3),
      variants: [variant],
    })
  }
  const products = [...byName.values()]
  return {
    products: products.slice(0, MAX_IMPORT_PRODUCTS),
    found: (Object.keys(index) as Column[]).filter((c) => c !== 'name'),
    skipped,
    error:
      products.length > MAX_IMPORT_PRODUCTS
        ? `Up to ${MAX_IMPORT_PRODUCTS} products at a time; the first ${MAX_IMPORT_PRODUCTS} will be added.`
        : products.length === 0
          ? 'No products found in this file.'
          : undefined,
  }
}

/** A sample sheet to fill in. */
export const TEMPLATE_CSV = [
  'name,variant,price,stock,description,photo',
  'Cotton Kurta,M,2400,5,Handmade cotton kurta,https://example.com/kurta.jpg',
  'Cotton Kurta,L,2400,3,,',
  'Pashmina Shawl,,6500,2,Pure pashmina,',
].join('\n')
