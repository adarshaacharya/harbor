import type { CustomerFieldValue } from '@harbor/shared'
import { asc } from 'drizzle-orm'
import type { Db } from './index.ts'
import { customerFields } from './schema.ts'

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]

export const listCustomerFields = (db: Db | Tx) =>
  db.select().from(customerFields).orderBy(asc(customerFields.createdAt))

/** Checked values by field id, split by where they're kept: null clears a field. */
export type CheckedFields = {
  /** In contacts.attributes.fields, where the AI reads them. */
  open: Record<string, string | null>
  /** In contacts.private_fields: the team's alone. */
  private: Record<string, string | null>
}

/**
 * Checks values for the shop's own fields: from the AI by field name, from the team by id. The AI can't set a
 * private field (it isn't told they exist), and fields the shop doesn't have are dropped, as is a value that isn't
 * one of a field's options (matched ignoring case, saved as the option is written). An empty value clears the field.
 */
export async function checkFieldValues(
  db: Db | Tx,
  given: Record<string, string> | undefined,
  from: 'ai' | 'team',
): Promise<CheckedFields> {
  const checked: CheckedFields = { open: {}, private: {} }
  const entries = Object.entries(given ?? {})
  if (entries.length === 0) return checked
  const fields = await listCustomerFields(db)
  const key = (s: string) => s.trim().toLowerCase()
  for (const [ref, raw] of entries) {
    const field = fields.find((f) => (from === 'team' ? f.id === ref : !f.private && key(f.name) === key(ref)))
    if (!field) continue
    const into = field.private ? checked.private : checked.open
    const value = raw.trim().slice(0, 200)
    if (!value) {
      into[field.id] = null
      continue
    }
    const option = field.options.length ? field.options.find((o) => key(o) === key(value)) : value
    if (option) into[field.id] = option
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

/**
 * The shop's fields with one customer's values, in the order the shop added them. Private fields only come when
 * asked for, by the team's screens: whatever reaches the AI is built without them.
 */
export async function fieldsOf(
  db: Db | Tx,
  values: { open?: Record<string, string>; private?: Record<string, string> },
  { withPrivate = false }: { withPrivate?: boolean } = {},
): Promise<CustomerFieldValue[]> {
  const fields = await listCustomerFields(db)
  return fields
    .filter((f) => withPrivate || !f.private)
    .map((f) => ({
      id: f.id,
      name: f.name,
      description: f.description,
      options: f.options,
      private: f.private,
      value: (f.private ? values.private : values.open)?.[f.id] ?? null,
    }))
}
