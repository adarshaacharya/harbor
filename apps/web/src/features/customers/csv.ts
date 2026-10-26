/** WhatsApp numbers are stored as digits with the country code; show them with a plus. */
export const displayPhone = (phone: string | null) => (phone && /^\d{11,15}$/.test(phone) ? `+${phone}` : phone)

/** Parses CSV text (quoted fields, commas or semicolons, CRLF) into rows of cells. */
export function parseCsv(text: string) {
  const firstLine = text.slice(0, text.indexOf('\n') >>> 0)
  const sep = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ';' : ','
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"'
        i++
      } else if (ch === '"') quoted = false
      else cell += ch
    } else if (ch === '"') quoted = true
    else if (ch === sep) {
      row.push(cell)
      cell = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      row.push(cell)
      if (row.some((c) => c.trim())) rows.push(row)
      row = []
      cell = ''
    } else cell += ch
  }
  row.push(cell)
  if (row.some((c) => c.trim())) rows.push(row)
  return rows
}

const headerNames = {
  name: ['name', 'full name', 'customer', 'customer name', 'first name'],
  phone: ['phone', 'mobile', 'number', 'phone number', 'whatsapp', 'contact', 'cell'],
  email: ['email', 'e-mail', 'email address'],
  city: ['city', 'town', 'location'],
  labels: ['labels', 'label', 'tags', 'tag', 'group'],
} as const

export type ImportField = keyof typeof headerNames

/** Which column holds each field, guessed from the header row. */
export function guessColumns(header: string[]) {
  const normalized = header.map((h) => h.trim().toLowerCase().replace(/^﻿/, ''))
  const found: Partial<Record<ImportField, number>> = {}
  for (const [field, names] of Object.entries(headerNames) as [ImportField, readonly string[]][]) {
    const index = normalized.findIndex((h) => names.includes(h))
    if (index >= 0) found[field] = index
  }
  return found
}
