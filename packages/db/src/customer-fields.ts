import type { CustomerFieldValue } from '@omni/shared'
import { asc } from 'drizzle-orm'
import type { Db } from './index.ts'
import { customerFields } from './schema.ts'

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]

export const listCustomerFields = (db: Db | Tx) =>
  db.select().from(customerFields).orderBy(asc(customerFields.createdAt))

/**
 * Checks values for the shop's own fields, given by field name (from the AI) or id (from the team). Fields the shop
 * doesn't have are dropped, and so is a value that isn't one of a field's options (matched ignoring case, saved as
 * the option is written). An empty value clears the field: it comes back as null. Keyed by field id.
 */
export async function checkFieldValues(
  db: Db | Tx,
  given: Record<string, string> | undefined,
  by: 'name' | 'id',
): Promise<Record<string, string | null>> {
  const entries = Object.entries(given ?? {})
  if (entries.length === 0) return {}
  const fields = await listCustomerFields(db)
  const key = (s: string) => s.trim().toLowerCase()
  const checked: Record<string, string | null> = {}
  for (const [ref, raw] of entries) {
    const field = fields.find((f) => (by === 'id' ? f.id === ref : key(f.name) === key(ref)))
    if (!field) continue
    const value = raw.trim().slice(0, 200)
    if (!value) {
      checked[field.id] = null
      continue
    }
    const option = field.options.length ? field.options.find((o) => key(o) === key(value)) : value
    if (option) checked[field.id] = option
  }
  return checked
}

/** Applies checked values to what a customer has saved: null clears a field. */
export function withFieldValues(current: Record<string, string> = {}, checked: Record<string, string | null>) {
  const next = { ...current }
  for (const [id, value] of Object.entries(checked)) {
    if (value === null) delete next[id]
    else next[id] = value
  }
  return next
}

/** The shop's fields with one customer's values, in the order the shop added them. */
export async function fieldsOf(db: Db | Tx, values: Record<string, string> = {}): Promise<CustomerFieldValue[]> {
  const fields = await listCustomerFields(db)
  return fields.map((f) => ({
    id: f.id,
    name: f.name,
    description: f.description,
    options: f.options,
    value: values[f.id] ?? null,
  }))
}
