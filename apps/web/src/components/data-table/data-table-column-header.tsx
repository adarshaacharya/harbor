import { type Column, type ColumnFilter, type RowData, Subscribe, type Table } from '@tanstack/react-table'
import { format } from 'date-fns'
import { ArrowDown, ArrowUp, ChevronDown, ChevronsUpDown, ChevronUp, ListFilter, Search, X } from 'lucide-react'
import * as React from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { DataTableFeatures } from '@/lib/data-table-features'
import type { ColumnFilterItem, FilterOperator, FilterVariant } from '@/lib/data-table-types'
import { formatFilterDate, parseFilterDate } from '@/lib/data-table-utils'
import { cn } from '@/lib/utils'

/**
 * A column header that sorts and filters, Excel style: click it for sort, a condition (greater than, between,
 * contains, before…) or a checklist of values, applied with OK. Filtered columns show a coral filter icon. Built
 * on Dice UI's filter items, so filters live in the URL and go to the server as they are.
 */

type Kind = 'list' | 'text' | 'number' | 'date'
const kindOf = (variant: FilterVariant | undefined): Kind | null =>
  variant === 'select' || variant === 'multiSelect'
    ? 'list'
    : variant === 'text'
      ? 'text'
      : variant === 'number' || variant === 'range'
        ? 'number'
        : variant === 'date' || variant === 'dateRange'
          ? 'date'
          : null

type Condition = { value: FilterOperator; label: string; two?: boolean; none?: boolean }
const LIST_CONDITIONS: Condition[] = [
  { value: 'inArray', label: 'Is any of' },
  { value: 'notInArray', label: 'Is none of' },
  { value: 'isEmpty', label: 'Is empty', none: true },
  { value: 'isNotEmpty', label: 'Isn’t empty', none: true },
]
const CONDITIONS: Record<Exclude<Kind, 'list'>, Condition[]> = {
  text: [
    { value: 'iLike', label: 'Contains' },
    { value: 'notILike', label: 'Doesn’t contain' },
    { value: 'eq', label: 'Is' },
    { value: 'ne', label: 'Is not' },
    { value: 'isEmpty', label: 'Is empty', none: true },
    { value: 'isNotEmpty', label: 'Isn’t empty', none: true },
  ],
  number: [
    { value: 'eq', label: 'Equals' },
    { value: 'ne', label: 'Doesn’t equal' },
    { value: 'gt', label: 'Greater than' },
    { value: 'gte', label: 'Greater than or equal to' },
    { value: 'lt', label: 'Less than' },
    { value: 'lte', label: 'Less than or equal to' },
    { value: 'isBetween', label: 'Between', two: true },
  ],
  date: [
    { value: 'eq', label: 'On' },
    { value: 'lt', label: 'Before' },
    { value: 'gt', label: 'After' },
    { value: 'isBetween', label: 'Between', two: true },
  ],
}

const SORT_LABELS: Record<Kind | 'none', [string, string]> = {
  list: ['Sort A to Z', 'Sort Z to A'],
  text: ['Sort A to Z', 'Sort Z to A'],
  number: ['Smallest to largest', 'Largest to smallest'],
  date: ['Oldest first', 'Newest first'],
  none: ['Sort ascending', 'Sort descending'],
}

const DAY = 24 * 60 * 60 * 1000
function datePresets() {
  const end = new Date().setHours(23, 59, 59, 999)
  const start = (back: number) => new Date().setHours(0, 0, 0, 0) - back * DAY
  const month = new Date(new Date().getFullYear(), new Date().getMonth(), 1).getTime()
  return [
    { label: 'Today', from: start(0), to: end },
    { label: 'Last 7 days', from: start(6), to: end },
    { label: 'Last 30 days', from: start(29), to: end },
    { label: 'This month', from: month, to: end },
  ]
}

/** `<input type="date">` value ↔ local midnight in ms. */
// A date filter's value is a day (YYYY-MM-DD, as links write it); older links hold a timestamp, read the same way.
const toInputDate = (value: string | undefined) => {
  const date = parseFilterDate(value)
  return date ? formatFilterDate(date) : ''
}

function setColumnFilter<TData extends RowData>(
  column: Column<DataTableFeatures, TData>,
  item: ColumnFilterItem | null,
) {
  column.table.setColumnFilters((prev: ColumnFilter[]) => [
    ...prev.filter((f) => f.id !== column.id),
    ...(item ? [item] : []),
  ])
}

interface DataTableColumnHeaderProps<TData extends RowData, TValue> {
  column: Column<DataTableFeatures, TData, TValue>
  label: string
  align?: 'start' | 'end'
  className?: string
}

export function DataTableColumnHeader<TData extends RowData, TValue>({
  column,
  label,
  align = 'start',
  className,
}: DataTableColumnHeaderProps<TData, TValue>) {
  const kind = kindOf(column.columnDef.meta?.variant)
  const canFilter = column.getCanFilter() && kind !== null
  const canSort = column.getCanSort()
  if (!canSort && !canFilter) return <div className={className}>{label}</div>

  return (
    <Subscribe
      source={column.table.store}
      selector={(state) => ({
        sort: state.sorting.find((s) => s.id === column.id),
        filterKey: JSON.stringify(state.columnFilters.find((f) => f.id === column.id) ?? null),
      })}
    >
      {({ sort, filterKey }) => (
        <HeaderMenu
          column={column as Column<DataTableFeatures, TData>}
          label={label}
          kind={kind}
          canSort={canSort}
          canFilter={canFilter}
          sortDirection={sort ? (sort.desc ? 'desc' : 'asc') : null}
          current={JSON.parse(filterKey) as ColumnFilterItem | null}
          align={align}
          className={className}
        />
      )}
    </Subscribe>
  )
}

function HeaderMenu<TData extends RowData>({
  column,
  label,
  kind,
  canSort,
  canFilter,
  sortDirection,
  current,
  align,
  className,
}: {
  column: Column<DataTableFeatures, TData>
  label: string
  kind: Kind | null
  canSort: boolean
  canFilter: boolean
  sortDirection: 'asc' | 'desc' | null
  current: ColumnFilterItem | null
  align: 'start' | 'end'
  className?: string
}) {
  const [open, setOpen] = React.useState(false)
  const [asc, desc] = SORT_LABELS[kind ?? 'none']
  const sortBy = (d: 'asc' | 'desc') => {
    if (sortDirection === d) column.clearSorting()
    else column.toggleSorting(d === 'desc', false)
    setOpen(false)
  }

  return (
    <div className={cn('flex', align === 'end' && 'justify-end', className)}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className="group/head -ms-1.5 flex h-7 items-center gap-1 rounded-md px-1.5 outline-none hover:bg-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring data-[state=open]:bg-accent data-[state=open]:text-foreground [&_svg]:size-3.5 [&_svg]:shrink-0"
          >
            {label}
            {current && (
              <ListFilter className="text-primary" strokeWidth={2.5}>
                <title>Filtered</title>
              </ListFilter>
            )}
            {sortDirection === 'desc' ? (
              <ChevronDown className="text-muted-foreground" />
            ) : sortDirection === 'asc' ? (
              <ChevronUp className="text-muted-foreground" />
            ) : (
              <ChevronsUpDown className="text-muted-foreground opacity-0 transition-opacity group-hover/head:opacity-100 group-data-[state=open]/head:opacity-100" />
            )}
          </button>
        </PopoverTrigger>
        <PopoverContent align={align} className="w-64 p-0 text-[13px]">
          {canSort && (
            <div className="flex flex-col p-1">
              <MenuButton active={sortDirection === 'asc'} onClick={() => sortBy('asc')}>
                <ArrowUp />
                {asc}
              </MenuButton>
              <MenuButton active={sortDirection === 'desc'} onClick={() => sortBy('desc')}>
                <ArrowDown />
                {desc}
              </MenuButton>
            </div>
          )}
          {current && (
            <div className={cn('p-1', canSort && 'border-t')}>
              <MenuButton
                onClick={() => {
                  setColumnFilter(column, null)
                  setOpen(false)
                }}
              >
                <X />
                Clear filter from “{label}”
              </MenuButton>
            </div>
          )}
          {canFilter && kind && (
            <FilterEditor
              key={JSON.stringify(current)}
              column={column}
              kind={kind}
              current={current}
              onDone={() => setOpen(false)}
              bordered={canSort || Boolean(current)}
            />
          )}
        </PopoverContent>
      </Popover>
    </div>
  )
}

function MenuButton({
  active,
  children,
  onClick,
}: {
  active?: boolean
  children: React.ReactNode
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'flex h-8 w-full items-center gap-2 rounded-md px-2 text-start text-foreground outline-none hover:bg-accent focus-visible:bg-accent [&_svg]:size-3.5 [&_svg]:text-muted-foreground',
        active && 'font-medium [&_svg]:text-primary',
      )}
    >
      {children}
    </button>
  )
}

function FilterEditor<TData extends RowData>({
  column,
  kind,
  current,
  onDone,
  bordered,
}: {
  column: Column<DataTableFeatures, TData>
  kind: Kind
  current: ColumnFilterItem | null
  onDone: () => void
  bordered: boolean
}) {
  const meta = column.columnDef.meta
  const variant = meta?.variant ?? 'text'
  const options = meta?.options ?? []
  const currentValues = current ? (Array.isArray(current.value) ? current.value : [current.value]) : []

  // List columns: a checklist with "any of" / "none of". Everything ticked (or nothing) for "any of" is no filter.
  const listed = current?.operator === 'inArray' || current?.operator === 'notInArray'
  const [ticked, setTicked] = React.useState<string[]>(listed ? currentValues : options.map((o) => o.value))
  const [find, setFind] = React.useState('')
  const idBase = React.useId()
  // Other columns: one condition.
  const conditions = kind === 'list' ? LIST_CONDITIONS : CONDITIONS[kind]
  const [operator, setOperator] = React.useState<FilterOperator>(
    current && conditions.some((c) => c.value === current.operator) ? current.operator : (conditions[0]?.value ?? 'eq'),
  )
  const [first, setFirst] = React.useState(currentValues[0] ?? '')
  const [second, setSecond] = React.useState(currentValues[1] ?? '')
  const condition = conditions.find((c) => c.value === operator)

  const item = (op: FilterOperator, value: string | string[]): ColumnFilterItem => ({
    id: column.id,
    variant,
    operator: op,
    value,
    filterId: `${column.id}-0`,
  })

  function apply() {
    if (kind === 'list' && !condition?.none) {
      const all = ticked.length === 0 || ticked.length === options.length
      const none = operator === 'notInArray'
      // "None of" everything would hide every row; "any of" everything filters nothing.
      setColumnFilter(column, ticked.length === 0 || (!none && all) ? null : item(operator, ticked))
    } else if (condition?.none) {
      setColumnFilter(column, item(operator, ''))
    } else if (condition?.two) {
      setColumnFilter(column, first || second ? item('isBetween', [first, second]) : null)
    } else {
      setColumnFilter(column, first.trim() ? item(operator, first.trim()) : null)
    }
    onDone()
  }

  const shown = options.filter((o) => o.label.toLowerCase().includes(find.trim().toLowerCase()))
  const valueInput = (value: string, set: (v: string) => void, placeholder: string) =>
    kind === 'date' ? (
      <Input
        type="date"
        aria-label={placeholder}
        value={toInputDate(value)}
        onChange={(e) => set(e.target.value)}
        className="h-8 text-[13px]"
      />
    ) : (
      <Input
        inputMode={kind === 'number' ? 'decimal' : undefined}
        aria-label={placeholder}
        placeholder={placeholder}
        value={value}
        onChange={(e) => set(kind === 'number' ? e.target.value.replace(/[^\d.-]/g, '') : e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && apply()}
        className="h-8 text-[13px]"
      />
    )

  return (
    <div className={cn('flex flex-col gap-2 p-2.5', bordered && 'border-t')}>
      {kind === 'list' && (
        <Select value={operator} onValueChange={(v) => setOperator(v as FilterOperator)}>
          <SelectTrigger size="sm" className="h-8 w-full text-[13px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {conditions.map((c) => (
              <SelectItem key={c.value} value={c.value} className="text-[13px]">
                {c.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      {kind === 'list' && !condition?.none && (
        <>
          {options.length > 6 && (
            <div className="relative">
              <Search className="absolute start-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                placeholder="Search"
                aria-label="Search values"
                value={find}
                onChange={(e) => setFind(e.target.value)}
                className="h-8 ps-7 text-[13px]"
              />
            </div>
          )}
          <div className="flex max-h-56 flex-col overflow-y-auto">
            <div className="flex h-8 items-center gap-2 rounded-md px-1.5 hover:bg-accent">
              <Checkbox
                id={`${idBase}-all`}
                checked={ticked.length === options.length ? true : ticked.length ? 'indeterminate' : false}
                onCheckedChange={(on) => setTicked(on ? options.map((o) => o.value) : [])}
              />
              <label htmlFor={`${idBase}-all`} className="flex-1 cursor-pointer text-muted-foreground">
                Select all
              </label>
            </div>
            {shown.map((option) => (
              <div key={option.value} className="flex h-8 items-center gap-2 rounded-md px-1.5 hover:bg-accent">
                <Checkbox
                  id={`${idBase}-${option.value}`}
                  checked={ticked.includes(option.value)}
                  onCheckedChange={(on) =>
                    setTicked((t) => (on ? [...t, option.value] : t.filter((v) => v !== option.value)))
                  }
                />
                <label htmlFor={`${idBase}-${option.value}`} className="flex-1 cursor-pointer">
                  {option.label}
                </label>
              </div>
            ))}
          </div>
        </>
      )}

      {kind === 'date' && (
        <div className="flex flex-wrap gap-1">
          {datePresets().map((p) => (
            <button
              key={p.label}
              type="button"
              onClick={() => {
                setColumnFilter(column, item('isBetween', [String(p.from), String(p.to)]))
                onDone()
              }}
              className="h-6 rounded-md border px-2 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              {p.label}
            </button>
          ))}
        </div>
      )}

      {kind !== 'list' && (
        <>
          <Select value={operator} onValueChange={(v) => setOperator(v as FilterOperator)}>
            <SelectTrigger size="sm" className="h-8 w-full text-[13px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {conditions.map((c) => (
                <SelectItem key={c.value} value={c.value} className="text-[13px]">
                  {c.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {!condition?.none &&
            (condition?.two ? (
              <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-1.5">
                {valueInput(first, setFirst, 'From')}
                <span className="text-xs text-muted-foreground">and</span>
                {valueInput(second, setSecond, 'To')}
              </div>
            ) : (
              valueInput(first, setFirst, 'Value')
            ))}
        </>
      )}

      <div className="flex justify-end gap-1.5 pt-1">
        <Button variant="ghost" size="sm" className="h-7" onClick={onDone}>
          Cancel
        </Button>
        <Button size="sm" className="h-7" onClick={apply}>
          OK
        </Button>
      </div>
    </div>
  )
}

const CHIP_OPERATOR: Partial<Record<FilterOperator, string>> = {
  iLike: 'contains',
  notILike: 'doesn’t contain',
  eq: 'is',
  ne: 'is not',
  gt: '>',
  gte: '≥',
  lt: '<',
  lte: '≤',
  isEmpty: 'is empty',
  isNotEmpty: 'isn’t empty',
}

/** One readable line per filter: "Total > 5,000", "Payment: Paid, Unpaid", "Placed 1 Oct – 7 Oct". */
function describe<TData extends RowData>(table: Table<DataTableFeatures, TData>, f: ColumnFilterItem) {
  const meta = table.getColumn(f.id)?.columnDef.meta
  const label = meta?.label ?? f.id
  const kind = kindOf(f.variant)
  const values = Array.isArray(f.value) ? f.value : [f.value]
  const show = (v: string) =>
    kind === 'date'
      ? (() => {
          const date = parseFilterDate(v)
          return date ? format(date, 'd MMM') : '…'
        })()
      : kind === 'number'
        ? Number(v).toLocaleString('en')
        : (meta?.options?.find((o) => o.value === v)?.label ?? v)
  if (f.operator === 'inArray') return `${label}: ${values.map(show).join(', ')}`
  if (f.operator === 'notInArray') return `${label} not ${values.map(show).join(', ')}`
  if (f.operator === 'isBetween') return `${label} ${show(values[0] ?? '')} – ${show(values[1] ?? '')}`
  if (f.operator === 'isEmpty' || f.operator === 'isNotEmpty') return `${label} ${CHIP_OPERATOR[f.operator]}`
  if (kind === 'date') {
    const word = f.operator === 'lt' ? 'before' : f.operator === 'gt' ? 'after' : 'on'
    return `${label} ${word} ${show(values[0] ?? '')}`
  }
  return `${label} ${CHIP_OPERATOR[f.operator] ?? f.operator} ${show(values[0] ?? '')}`
}

/** The active filters as removable chips, with Clear all. Nothing shows when no filter is on. */
export function DataTableFilterChips<TData extends RowData>({
  table,
  className,
}: {
  table: Table<DataTableFeatures, TData>
  className?: string
}) {
  return (
    <Subscribe source={table.atoms.columnFilters} selector={(filters) => JSON.stringify(filters)}>
      {(key) => {
        const filters = JSON.parse(key) as ColumnFilterItem[]
        if (filters.length === 0) return null
        return (
          <div className={cn('flex flex-wrap items-center gap-1.5', className)}>
            {filters.map((f) => (
              <span
                key={f.filterId ?? f.id}
                className="inline-flex h-6 items-center gap-1 rounded-md border border-primary/25 bg-primary/8 ps-2 pe-0.5 text-xs text-foreground"
              >
                {describe(table, f)}
                <button
                  type="button"
                  aria-label={`Remove filter: ${describe(table, f)}`}
                  onClick={() => table.setColumnFilters((prev: ColumnFilter[]) => prev.filter((p) => p.id !== f.id))}
                  className="flex size-5 items-center justify-center rounded text-muted-foreground hover:bg-primary/15 hover:text-foreground"
                >
                  <X className="size-3" />
                </button>
              </span>
            ))}
            <button
              type="button"
              onClick={() => table.resetColumnFilters(true)}
              className="h-6 px-1.5 text-xs text-muted-foreground hover:text-foreground"
            >
              Clear all
            </button>
          </div>
        )
      }}
    </Subscribe>
  )
}
