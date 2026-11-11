// From Dice UI (https://github.com/sadmann7/diceui, MIT), adapted to this app's folders. Added here: opening a row,
// the open row's highlight, day (or any) groups with a summary row, our empty state, and the app's row density.

import {
  type Cell,
  type ColumnPinningPosition,
  FlexRender,
  type Header,
  type ReactTable,
  type Row,
  type RowData,
  Subscribe,
} from '@tanstack/react-table'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import * as React from 'react'
import { Button } from '@/components/ui/button'
import { useDirection } from '@/components/ui/direction'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useListKeys } from '@/hooks/use-list-keys'
import type { DataTableFeatures } from '@/lib/data-table-features'
import {
  getAriaSort,
  getColumnPinningStyle,
  getColumnSizingStyle,
  getVisibleSelectedRows,
} from '@/lib/data-table-utils'
import { cn } from '@/lib/utils'

/** How rows behave beyond Dice UI's table: open on click, show which one is open, and group under headings. */
interface RowOptions<TData> {
  onRowClick?: (row: TData) => void
  isRowActive?: (row: TData) => boolean
  /** Esc: close the open row (with `onRowClick` and `isRowActive`, j / k also move between rows). */
  onRowClose?: () => void
  /** Rows with the same key sit under one heading, in the order they come (sort by the same thing first). */
  groupBy?: (row: TData) => string
  renderGroup?: (key: string, rows: TData[]) => React.ReactNode
  /** Shown instead of rows when there are none. */
  empty?: React.ReactNode
  /** Rows that open to show more underneath (a product's sizes): what to show, and which rows are open. */
  renderExpanded?: (row: TData) => React.ReactNode
  isExpanded?: (row: TData) => boolean
}

interface DataTableProps<TData extends RowData>
  extends Omit<React.ComponentProps<'div'>, 'onClick'>,
    RowOptions<TData> {
  table: ReactTable<DataTableFeatures, TData, unknown>
  actionBar?: React.ReactNode
  /** What a row is, for the footer: ["order", "orders"]. */
  noun?: [string, string]
  /** First load: placeholder rows instead of "nothing matches". */
  loading?: boolean
  /** New results on their way (sort, filter, page): a thin bar over the old rows instead of a flash. */
  pending?: boolean
  /** Shown beside the count, e.g. the total of every matching order. */
  footerNote?: React.ReactNode
}

export function DataTable<TData extends RowData>({
  table,
  actionBar,
  noun = ['row', 'rows'],
  loading = false,
  pending = false,
  footerNote,
  onRowClick,
  isRowActive,
  onRowClose,
  groupBy,
  renderGroup,
  empty,
  renderExpanded,
  isExpanded,
  children,
  className,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
  ...props
}: DataTableProps<TData>) {
  const rowOptions = { onRowClick, isRowActive, groupBy, renderGroup, empty, renderExpanded, isExpanded }
  // Rows that open (an order in its side panel): j / k open the next or previous one, Esc closes it.
  const rows = table.getRowModel().rows
  useListKeys(
    onRowClick && isRowActive ? rows.map((r) => r.id) : [],
    isRowActive ? rows.find((r) => isRowActive(r.original))?.id : undefined,
    (id) => {
      const row = id ? rows.find((r) => r.id === id) : undefined
      if (row) onRowClick?.(row.original)
      else if (!id) onRowClose?.()
    },
  )
  const dir = useDirection()

  return (
    <div
      data-slot="data-table"
      dir={dir}
      className={cn('flex w-full flex-col gap-2 overflow-auto', className)}
      {...props}
    >
      {children}
      <div className="relative isolate">
        {pending && !loading && (
          <div className="absolute inset-x-0 top-9 z-10 h-0.5 overflow-hidden" role="progressbar" aria-label="Loading">
            <div className="h-full w-1/3 animate-[table-loading_1.1s_linear_infinite] bg-primary/70 motion-reduce:w-full motion-reduce:animate-pulse" />
          </div>
        )}
        <DataTableLayout table={table} aria-label={ariaLabel} aria-labelledby={ariaLabelledBy}>
          <DataTableHeader table={table} />
          {loading ? <DataTableLoadingRows table={table} /> : <DataTableBody table={table} {...rowOptions} />}
        </DataTableLayout>
      </div>
      <div className="flex flex-col gap-2.5">
        {!loading && <DataTableFooter table={table} noun={noun} note={footerNote} />}
        {actionBar ? <DataTableActionBar table={table} actionBar={actionBar} /> : null}
      </div>
    </div>
  )
}

interface DataTableLayoutProps<TData extends RowData>
  extends Pick<React.ComponentProps<'table'>, 'aria-label' | 'aria-labelledby'> {
  table: ReactTable<DataTableFeatures, TData, unknown>
  children: React.ReactNode
}

function DataTableLayout<TData extends RowData>({ table, children, ...props }: DataTableLayoutProps<TData>) {
  return (
    <table.Subscribe
      selector={(state) => ({
        columnOrder: state.columnOrder,
        columnPinning: state.columnPinning,
        columnSizing: state.columnSizing,
        columnVisibility: state.columnVisibility,
      })}
    >
      {() => (
        <Table className="table-fixed text-[13px]" style={getColumnSizingStyle(table)} {...props}>
          {children}
        </Table>
      )}
    </table.Subscribe>
  )
}

interface DataTableHeaderProps<TData extends RowData> {
  table: ReactTable<DataTableFeatures, TData, unknown>
}

function DataTableHeader<TData extends RowData>({ table }: DataTableHeaderProps<TData>) {
  return (
    <table.Subscribe
      selector={(state) => ({
        columnOrder: state.columnOrder,
        columnPinning: state.columnPinning,
        columnVisibility: state.columnVisibility,
      })}
    >
      {() => (
        <TableHeader>
          {table.getHeaderGroups().map((headerGroup) => (
            <TableRow key={headerGroup.id} className="group/row">
              {headerGroup.headers.map((header) => (
                <DataTableHeadCell key={header.id} header={header} pinned={header.column.getIsPinned()} />
              ))}
            </TableRow>
          ))}
        </TableHeader>
      )}
    </table.Subscribe>
  )
}

interface DataTableHeadCellProps<TData extends RowData> {
  header: Header<DataTableFeatures, TData>
  pinned: ColumnPinningPosition
}

function DataTableHeadCell<TData extends RowData>({ header, pinned }: DataTableHeadCellProps<TData>) {
  return (
    <Subscribe
      source={header.column.table.atoms.sorting}
      selector={(sorting) => getAriaSort(sorting, header.column.id)}
    >
      {(ariaSort) => (
        <TableHead
          aria-sort={ariaSort}
          colSpan={header.colSpan}
          className={cn('h-9 text-xs font-medium text-muted-foreground', getCellClassName(pinned))}
          style={getColumnPinningStyle(header.column)}
        >
          {header.isPlaceholder ? null : <FlexRender header={header} />}
        </TableHead>
      )}
    </Subscribe>
  )
}

interface DataTableBodyProps<TData extends RowData> extends RowOptions<TData> {
  table: ReactTable<DataTableFeatures, TData, unknown>
}

function DataTableBody<TData extends RowData>({
  table,
  groupBy,
  renderGroup,
  empty,
  renderExpanded,
  isExpanded,
  ...rowOptions
}: DataTableBodyProps<TData>) {
  const rows = table.getRowModel().rows
  const span = table.getVisibleLeafColumns().length || 1
  const withExpanded = (row: (typeof rows)[number]) => (
    <React.Fragment key={row.id}>
      <DataTableRow row={row} expanded={isExpanded?.(row.original)} {...rowOptions} />
      {renderExpanded && isExpanded?.(row.original) && (
        <TableRow className="bg-sidebar/60 hover:bg-sidebar/60">
          <TableCell colSpan={span} className="p-0">
            {renderExpanded(row.original)}
          </TableCell>
        </TableRow>
      )}
    </React.Fragment>
  )

  if (!rows.length) {
    return (
      <Subscribe source={table.atoms.columnVisibility}>
        {() => (
          <TableBody>
            <TableRow className="hover:bg-transparent">
              <TableCell colSpan={span} className="h-32 text-center text-muted-foreground">
                {empty ?? 'Nothing matches.'}
              </TableCell>
            </TableRow>
          </TableBody>
        )}
      </Subscribe>
    )
  }

  if (!groupBy) {
    return <TableBody>{rows.map(withExpanded)}</TableBody>
  }

  // Consecutive rows with the same key form a group, headed by a summary row.
  const groups: { key: string; rows: typeof rows }[] = []
  for (const row of rows) {
    const key = groupBy(row.original)
    const last = groups.at(-1)
    if (last?.key === key) last.rows.push(row)
    else groups.push({ key, rows: [row] })
  }
  return (
    <TableBody>
      {groups.map((group) => (
        <React.Fragment key={group.key}>
          <TableRow className="bg-sidebar hover:bg-sidebar">
            <TableCell colSpan={span} className="h-8 py-0 text-xs">
              {renderGroup
                ? renderGroup(
                    group.key,
                    group.rows.map((r) => r.original),
                  )
                : group.key}
            </TableCell>
          </TableRow>
          {group.rows.map(withExpanded)}
        </React.Fragment>
      ))}
    </TableBody>
  )
}

interface DataTableRowProps<TData extends RowData> extends Pick<RowOptions<TData>, 'onRowClick' | 'isRowActive'> {
  row: Row<DataTableFeatures, TData>
  expanded?: boolean
}

const DataTableRow = React.memo(DataTableRowImpl) as typeof DataTableRowImpl

/** Clicks on controls inside a row (checkboxes, buttons, links) don't open it. */
const fromControl = (target: EventTarget) =>
  target instanceof Element && Boolean(target.closest('button, a, input, label, [role="checkbox"], [role="menuitem"]'))

function DataTableRowImpl<TData extends RowData>({ row, onRowClick, isRowActive, expanded }: DataTableRowProps<TData>) {
  const active = isRowActive?.(row.original) ?? false
  return (
    <Subscribe
      source={row.table.store}
      selector={(state) => ({
        columnOrder: state.columnOrder,
        columnPinning: state.columnPinning,
        columnVisibility: state.columnVisibility,
        isSelected: state.rowSelection[row.id] === true,
      })}
    >
      {({ isSelected }) => (
        <TableRow
          data-state={isSelected ? 'selected' : undefined}
          data-active={active || undefined}
          data-row-id={row.id}
          data-expanded={expanded || undefined}
          onClick={onRowClick ? (e) => !fromControl(e.target) && onRowClick(row.original) : undefined}
          className={cn(
            'group/row data-[state=selected]:bg-primary/10',
            onRowClick && 'cursor-pointer',
            active && 'bg-accent hover:bg-accent',
          )}
        >
          {row.getVisibleCells().map((cell) => (
            <DataTableCell key={cell.id} cell={cell} pinned={cell.column.getIsPinned()} />
          ))}
        </TableRow>
      )}
    </Subscribe>
  )
}

interface DataTableCellProps<TData extends RowData> {
  cell: Cell<DataTableFeatures, TData>
  pinned: ColumnPinningPosition
}

const DataTableCell = React.memo(DataTableCellImpl) as typeof DataTableCellImpl

function DataTableCellImpl<TData extends RowData>({ cell, pinned }: DataTableCellProps<TData>) {
  return (
    <TableCell className={cn('h-12 py-1.5', getCellClassName(pinned))} style={getColumnPinningStyle(cell.column)}>
      <FlexRender cell={cell} />
    </TableCell>
  )
}

/** Grey placeholder rows for the first load, so an unfinished load never reads as "nothing matches". */
function DataTableLoadingRows<TData extends RowData>({
  table,
}: {
  table: ReactTable<DataTableFeatures, TData, unknown>
}) {
  const columns = table.getVisibleLeafColumns()
  return (
    <TableBody>
      {Array.from({ length: 6 }, (_, row) => (
        <TableRow key={row} className="hover:bg-transparent">
          {columns.map((column) => (
            <TableCell key={column.id} className="h-12">
              <span className="block h-3 w-3/4 animate-pulse rounded bg-muted" />
            </TableCell>
          ))}
        </TableRow>
      ))}
    </TableBody>
  )
}

/** "17 orders", and on longer lists "1–50 of 240" with previous / next. */
function DataTableFooter<TData extends RowData>({
  table,
  noun,
  note,
}: {
  table: ReactTable<DataTableFeatures, TData, unknown>
  noun: [string, string]
  note?: React.ReactNode
}) {
  return (
    <table.Subscribe selector={(state) => state.pagination}>
      {({ pageIndex, pageSize }) => {
        const total = table.getRowCount()
        if (total === 0) return null
        const from = pageIndex * pageSize + 1
        const to = Math.min(total, (pageIndex + 1) * pageSize)
        const paged = table.getPageCount() > 1
        return (
          <div className="flex h-9 items-center gap-2 text-xs text-muted-foreground">
            <span className="flex-1 tabular-nums">
              {paged
                ? `${from}–${to} of ${total.toLocaleString('en')} ${noun[1]}`
                : `${total.toLocaleString('en')} ${total === 1 ? noun[0] : noun[1]}`}
              {note && <span className="text-foreground"> · {note}</span>}
            </span>
            {paged && (
              <span className="flex gap-0.5">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Previous page"
                  disabled={!table.getCanPreviousPage()}
                  onClick={() => table.previousPage()}
                >
                  <ChevronLeft />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Next page"
                  disabled={!table.getCanNextPage()}
                  onClick={() => table.nextPage()}
                >
                  <ChevronRight />
                </Button>
              </span>
            )}
          </div>
        )
      }}
    </table.Subscribe>
  )
}

interface DataTableActionBarProps<TData extends RowData> {
  table: ReactTable<DataTableFeatures, TData, unknown>
  actionBar: React.ReactNode
}

function DataTableActionBar<TData extends RowData>({ table, actionBar }: DataTableActionBarProps<TData>) {
  return (
    <table.Subscribe selector={() => getVisibleSelectedRows(table).length > 0}>
      {(hasVisibleSelectedRows) => (hasVisibleSelectedRows ? actionBar : null)}
    </table.Subscribe>
  )
}

function getCellClassName(pinned: ColumnPinningPosition) {
  return pinned
    ? 'overflow-hidden bg-background transition-colors group-hover/row:bg-[color-mix(in_srgb,var(--muted)_50%,var(--background))] group-has-aria-expanded/row:bg-[color-mix(in_srgb,var(--muted)_50%,var(--background))] group-data-[state=selected]/row:bg-muted'
    : 'overflow-hidden'
}
