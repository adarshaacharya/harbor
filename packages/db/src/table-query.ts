import type { TableQuery } from '@harbor/shared'
import { and, type SQL, type SQLWrapper, sql } from 'drizzle-orm'

/**
 * Server-side tables: each list declares which columns can be filtered and sorted, as SQL, and the browser's
 * query becomes one WHERE and ORDER BY. Unknown columns, wrong operators and unreadable values are skipped, never
 * an error. Idea from the team's Venrex dashboard; written for our query shape (see `tableQuery` in @harbor/shared).
 */
/** `tags` is a text[] column (labels, channels): "any of" means it shares at least one value. */
export type FilterField = { variant: 'text' | 'number' | 'date' | 'select' | 'tags'; sql: SQLWrapper }
export type FilterFields = Record<string, FilterField>

type Filter = TableQuery['filters'][number]

const list = (value: Filter['value']) => (Array.isArray(value) ? value : value ? [value] : [])
const first = (value: Filter['value']) => (Array.isArray(value) ? (value[0] ?? '') : value)
/** `%` and `_` typed by the owner match themselves, not "anything". */
export const likePattern = (value: string) => `%${value.replace(/[\\%_]/g, '\\$&')}%`

function toNumber(raw: string) {
  const n = Number(raw.replace(/[^\d.-]/g, ''))
  return raw.trim() !== '' && Number.isFinite(n) ? n : null
}

function toDate(raw: string) {
  const ms = Number(raw)
  const date = Number.isFinite(ms) ? new Date(ms) : new Date(raw)
  return Number.isNaN(date.getTime()) ? null : date
}

function condition(field: FilterField, filter: Filter): SQL | undefined {
  const column = field.sql
  const { operator, value } = filter
  if (operator === 'isEmpty' && field.variant !== 'tags') {
    return field.variant === 'text' ? sql`coalesce(${column}, '') = ''` : sql`${column} is null`
  }
  if (operator === 'isNotEmpty' && field.variant !== 'tags') {
    return field.variant === 'text' ? sql`coalesce(${column}, '') <> ''` : sql`${column} is not null`
  }

  if (field.variant === 'text') {
    const text = first(value).trim()
    if (!text) return undefined
    if (operator === 'iLike') return sql`${column} ilike ${likePattern(text)}`
    if (operator === 'notILike') return sql`coalesce(${column}, '') not ilike ${likePattern(text)}`
    if (operator === 'eq') return sql`lower(${column}) = lower(${text})`
    if (operator === 'ne') return sql`lower(coalesce(${column}, '')) <> lower(${text})`
    return undefined
  }

  if (field.variant === 'tags') {
    const values = list(value).filter(Boolean)
    if (operator === 'isEmpty') return sql`cardinality(coalesce(${column}, '{}')) = 0`
    if (operator === 'isNotEmpty') return sql`cardinality(coalesce(${column}, '{}')) > 0`
    if (values.length === 0) return undefined
    const items = sql`array[${sql.join(
      values.map((v) => sql`${v}`),
      sql`, `,
    )}]::text[]`
    if (operator === 'inArray' || operator === 'eq') return sql`${column}::text[] && ${items}`
    if (operator === 'notInArray' || operator === 'ne') return sql`not (coalesce(${column}::text[], '{}') && ${items})`
    return undefined
  }

  if (field.variant === 'select') {
    const values = list(value).filter(Boolean)
    if (values.length === 0) return undefined
    const items = sql.join(
      values.map((v) => sql`${v}`),
      sql`, `,
    )
    if (operator === 'inArray' || operator === 'eq') return sql`${column}::text in (${items})`
    if (operator === 'notInArray' || operator === 'ne') return sql`${column}::text not in (${items})`
    return undefined
  }

  const parse = field.variant === 'number' ? toNumber : toDate
  if (operator === 'isBetween') {
    const [from, to] = list(value).map((v) => (v ? parse(v) : null))
    return and(from != null ? sql`${column} >= ${from}` : undefined, to != null ? sql`${column} <= ${to}` : undefined)
  }
  const v = parse(first(value))
  if (v == null) return undefined
  switch (operator) {
    case 'eq':
      return sql`${column} = ${v}`
    case 'ne':
      return sql`${column} <> ${v}`
    case 'lt':
      return sql`${column} < ${v}`
    case 'lte':
      return sql`${column} <= ${v}`
    case 'gt':
      return sql`${column} > ${v}`
    case 'gte':
      return sql`${column} >= ${v}`
    default:
      return undefined
  }
}

/** Every filter the list knows, joined with AND. */
export function tableWhere(fields: FilterFields, filters: TableQuery['filters']) {
  return and(
    ...filters.map((f) => {
      const field = fields[f.id]
      return field ? condition(field, f) : undefined
    }),
  )
}

/** The requested sort over known columns, then `fallback` so equal rows keep a stable order across pages. */
export function tableOrderBy(columns: Record<string, SQLWrapper>, sort: TableQuery['sort'], fallback: SQL[]) {
  const picked = sort.flatMap((s) => {
    const column = columns[s.id]
    return column ? [s.desc ? sql`${column} desc nulls last` : sql`${column} asc nulls last`] : []
  })
  return [...picked, ...fallback]
}

export const tableOffset = (q: TableQuery) => (q.page - 1) * q.perPage
