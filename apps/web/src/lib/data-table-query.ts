import type { TableOperator, TableQueryInput } from '@harbor/shared'
import type { ColumnFilter, ColumnSort, PaginationState } from '@tanstack/react-table'
import type { ColumnFilterItem } from '@/lib/data-table-types'
import { parseFilterDate } from '@/lib/data-table-utils'

const startOfDay = (ms: number) => new Date(ms).setHours(0, 0, 0, 0)
const endOfDay = (ms: number) => new Date(ms).setHours(23, 59, 59, 999)
/** A filter's day (YYYY-MM-DD) or timestamp, as a time; NaN when it has none. */
const asMs = (v: string | undefined) => parseFilterDate(v)?.getTime() ?? Number.NaN

/**
 * A date filter as whole days in the viewer's time zone, so the server only compares timestamps: "on 5 Oct" is
 * 00:00–23:59 that day, "before" ends at the day's start, and a range includes both end days.
 */
function dateFilter(f: ColumnFilterItem): { operator: TableOperator; value: string | string[] } | null {
  const values = Array.isArray(f.value) ? f.value : [f.value]
  const a = asMs(values[0])
  const b = asMs(values[1])
  const s = (n: number) => String(n)
  switch (f.operator) {
    case 'eq':
      return Number.isNaN(a) ? null : { operator: 'isBetween', value: [s(startOfDay(a)), s(endOfDay(a))] }
    case 'lt':
      return Number.isNaN(a) ? null : { operator: 'lt', value: s(startOfDay(a)) }
    case 'lte':
      return Number.isNaN(a) ? null : { operator: 'lte', value: s(endOfDay(a)) }
    case 'gt':
      return Number.isNaN(a) ? null : { operator: 'gt', value: s(endOfDay(a)) }
    case 'gte':
      return Number.isNaN(a) ? null : { operator: 'gte', value: s(startOfDay(a)) }
    case 'isBetween':
      return {
        operator: 'isBetween',
        value: [Number.isNaN(a) ? '' : s(startOfDay(a)), Number.isNaN(b) ? '' : s(endOfDay(b))],
      }
    case 'isEmpty':
    case 'isNotEmpty':
      return { operator: f.operator, value: '' }
    default:
      return null
  }
}

/** The table's sort, filters and page, plus the search box, as the server's table query. */
export function toTableQuery(
  state: { pagination: PaginationState; sorting: ColumnSort[]; columnFilters: ColumnFilter[] },
  search?: string,
): TableQueryInput {
  // Filters read from the URL already carry their operator and type; anything without them is skipped.
  const items = state.columnFilters.filter((f): f is ColumnFilterItem => Boolean(f.operator && f.variant))
  const filters = items.flatMap((f) => {
    if (f.variant === 'date' || f.variant === 'dateRange') {
      const converted = dateFilter(f)
      return converted ? [{ id: f.id, ...converted }] : []
    }
    if (f.operator === 'isRelativeToToday') return []
    return [{ id: f.id, operator: f.operator as TableOperator, value: f.value }]
  })
  return {
    page: state.pagination.pageIndex + 1,
    perPage: state.pagination.pageSize,
    search: search?.trim() || undefined,
    sort: state.sorting.map((s) => ({ id: s.id, desc: s.desc })),
    filters,
  }
}
