/**
 * Reading a products spreadsheet, shared by setup's "Add products" (a CSV file) and the Google Sheets connector
 * (rows from the Sheets API, read every 15 minutes).
 */

/** One CSV cell for a download; leading = + - @ are escaped so spreadsheet apps don't run them as formulas. */
export function csvCell(value: unknown) {
  const text = value === null || value === undefined ? '' : String(value)
  const safe = /^[=+\-@]/.test(text) ? `'${text}` : text
  return /[",\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe
}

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
export type SheetColumn = keyof typeof COLUMNS

/** "Rs 2,400", "2400.50" → a number; null when there are no digits. */
const toNumber = (raw: string) => {
  const digits = raw.replace(/[^\d.-]/g, '').replace(/^\.+|\.+$/g, '')
  const n = Number(digits)
  return /\d/.test(digits) && Number.isFinite(n) ? n : null
}

export type SheetProduct = {
  /** A store's own id for it (WooCommerce, Shopify); sheets match by name instead. */
  externalId?: string
  name: string
  description?: string
  category?: string
  /** From a store's reviews: average 0–5 and how many. */
  rating?: { average: number; count: number }
  imageUrls: string[]
  /** The product's page on the store's website, where customers can buy it. */
  pageUrl?: string
  /** What the store calls its options, in label order ("Colour", "Size"). */
  optionNames?: string[]
  variants: {
    externalId?: string
    label: string
    price: number
    stock: number
    sku?: string
    /** The price before a sale, when the store marks it on sale. */
    compareAtPrice?: number
  }[]
}

export type SheetResult = {
  products: SheetProduct[]
  /** Columns found, by what they hold. */
  found: SheetColumn[]
  /** Rows left out, with why, for the preview. */
  skipped: { row: number; reason: string }[]
  error?: string
}

/** Which column holds what, by header name; unrecognised columns are left out. */
export function sheetColumns(header: string[]) {
  const index = {} as Partial<Record<SheetColumn, number>>
  header.forEach((h, i) => {
    const key = h.trim().toLowerCase()
    const column = (Object.keys(COLUMNS) as SheetColumn[]).find((c) => COLUMNS[c].test(key) && index[c] === undefined)
    if (column) index[column] = i
  })
  return index
}

/** The product and variant keys a sheet row matches on: the name, and the SKU or else the size. */
export const productKey = (name: string) => name.trim().toLowerCase()
export const variantKey = (v: { sku?: string | null; label: string }) => v.sku?.trim() || v.label.trim().toLowerCase()

/** Reads a products CSV: one row per product, or one per variant with the same name repeated. */
export const readProducts = (text: string, max: number) => readProductRows(parseCsv(text), max)

/**
 * Reads products from a sheet's rows (the first is the header). Products past `max` are left out, and the error
 * says so.
 */
export function readProductRows(table: string[][], max: number): SheetResult {
  const [header, ...rows] = table
  if (!header) return { products: [], found: [], skipped: [], error: 'The sheet is empty.' }
  const index = sheetColumns(header)
  if (index.name === undefined || index.price === undefined) {
    return { products: [], found: [], skipped: [], error: 'Add a “name” and a “price” column.' }
  }
  const at = (r: string[], c: SheetColumn) => (index[c] === undefined ? '' : String(r[index[c]] ?? '').trim())
  const byName = new Map<string, SheetProduct>()
  const skipped: SheetResult['skipped'] = []
  for (const [i, r] of rows.entries()) {
    if (!r.some((c) => String(c ?? '').trim())) continue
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
    const variant = {
      label: (at(r, 'variant') || 'Default').slice(0, 80),
      price,
      stock,
      ...(at(r, 'sku') && { sku: at(r, 'sku').slice(0, 80) }),
    }
    const photos = at(r, 'photo')
      .split(/[\s,|]+/)
      .filter((u) => /^https?:\/\//.test(u) && u.length <= 1000)
    const key = productKey(name)
    const known = byName.get(key)
    if (known) {
      if (known.variants.length < 100) known.variants.push(variant)
      known.imageUrls = [...new Set([...known.imageUrls, ...photos])].slice(0, 3)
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
    products: products.slice(0, max),
    found: (Object.keys(index) as SheetColumn[]).filter((c) => c !== 'name'),
    skipped,
    error:
      products.length > max
        ? `Up to ${max} products at a time; the first ${max} will be added.`
        : products.length === 0
          ? 'No products found in this sheet.'
          : undefined,
  }
}

/**
 * The address to read a sheet link from. A Google Sheets link (edit, share or published) becomes its CSV export for
 * the tab in the link; any other link is read as it is, so a CSV from elsewhere works too.
 */
export function sheetCsvUrl(link: string) {
  const url = new URL(link.trim())
  if (url.hostname !== 'docs.google.com' || !url.pathname.startsWith('/spreadsheets/')) return url.href
  const gid = url.hash.match(/gid=(\d+)/)?.[1] ?? url.searchParams.get('gid')
  // Published to the web: /spreadsheets/d/e/<id>/pubhtml or /pub → the same address with output=csv.
  const published = url.pathname.match(/^\/spreadsheets\/d\/e\/([\w-]+)/)
  if (published) {
    return `https://docs.google.com/spreadsheets/d/e/${published[1]}/pub?output=csv${gid ? `&gid=${gid}` : ''}`
  }
  const id = url.pathname.match(/^\/spreadsheets\/d\/([\w-]+)/)?.[1]
  if (!id) return url.href
  return `https://docs.google.com/spreadsheets/d/${id}/export?format=csv${gid ? `&gid=${gid}` : ''}`
}

/** A Google sheet link's spreadsheet id, or null for published links and other addresses. */
export function googleSheetId(link: string) {
  try {
    const url = new URL(link)
    return (
      (url.hostname === 'docs.google.com' && url.pathname.match(/^\/spreadsheets\/d\/(?!e\/)([\w-]+)/)?.[1]) || null
    )
  } catch {
    return null
  }
}
