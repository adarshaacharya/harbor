import {
  formatMoney,
  formatMoneyTotals,
  type OrderStatus,
  type OrdersSummary,
  type OrderView,
  totalsByCurrency,
} from '@harbor/shared'
import { useDebouncedCallback } from '@tanstack/react-pacer'
import { type QueryClient, useQuery, useQueryClient } from '@tanstack/react-query'
import { getRouteApi } from '@tanstack/react-router'
import type { Column, ColumnDef } from '@tanstack/react-table'
import { formatDistanceToNowStrict } from 'date-fns'
import { Check, Printer, ShieldAlert, ShoppingBag, Truck, X } from 'lucide-react'
import { useQueryState } from 'nuqs'
import { type MouseEvent, useCallback, useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { AiTag } from '@/components/ai-tag'
import { SearchInput } from '@/components/data/search-input'
import { type Stat, StatStrip } from '@/components/data/stat-strip'
import { ViewTabs } from '@/components/data/view-tabs'
import { DataTable } from '@/components/data-table/data-table'
import { DataTableColumnHeader, DataTableFilterChips } from '@/components/data-table/data-table-column-header'
import { getDataTableSelectColumn } from '@/components/data-table/data-table-select-column'
import { PageHeader } from '@/components/layout/page-header'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button, buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { ContactAvatar } from '@/features/inbox/channel'
import { ProductThumb } from '@/features/products/product-thumb'
import { useAbility } from '@/hooks/use-ability'
import { useDataTable } from '@/hooks/use-data-table'
import { useMediaQuery } from '@/hooks/use-media-query'
import { useIsMobile } from '@/hooks/use-mobile'
import {
  invalidateConversations,
  type OrderAction,
  orderByNumberQuery,
  ordersSummaryQuery,
  ordersTableQuery,
  orderTagsQuery,
  updateOrderStatus,
  workspaceQuery,
} from '@/lib/api'
import type { DataTableFeatures } from '@/lib/data-table-features'
import { toTableQuery } from '@/lib/data-table-query'
import { getVisibleSelectedRows } from '@/lib/data-table-utils'
import { prefetch } from '@/lib/prefetch'
import { cn } from '@/lib/utils'
import { ExportOrders } from './export-menu'
import { NewOrderButton } from './new-order-button'
import { OrderActionDialog } from './order-actions'
import { OrderDetail } from './order-detail'
import { OrderTag } from './order-tags'
import {
  defaultMessage,
  deliverTo,
  itemCount,
  itemsText,
  lineName,
  orderCustomer,
  orderStage,
  paymentInfo,
} from './order-utils'
import { StatusPill } from './status-pill'

export type OrdersTab = OrderStatus | 'all'

const tabs: { value: OrdersTab; label: string }[] = [
  { value: 'pending', label: 'To confirm' },
  { value: 'confirmed', label: 'To ship' },
  { value: 'fulfilled', label: 'Shipped' },
  { value: 'cancelled', label: 'Cancelled' },
  { value: 'all', label: 'All' },
]

const emptyText: Record<OrdersTab, string> = {
  pending: 'Nothing waiting for approval. Orders the AI places show up here first.',
  confirmed: 'No confirmed orders waiting to be sent.',
  fulfilled: 'No fulfilled orders yet.',
  cancelled: 'No cancelled orders.',
  all: 'No orders yet.',
}

const DAY_MS = 24 * 60 * 60 * 1000
const route = getRouteApi('/_authenticated/orders/')
const PAGE_SIZE = 50

/** Today, Yesterday, This week, then one group per month: few headings even when orders are sparse. */
function periodLabel(iso: string) {
  const date = new Date(iso)
  const now = new Date()
  const startOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const days = Math.round((startOf(now) - startOf(date)) / DAY_MS)
  if (days <= 0) return 'Today'
  if (days === 1) return 'Yesterday'
  if (days < 7) return 'This week'
  return date.toLocaleDateString('en', {
    month: 'long',
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  })
}

const ago = (iso: string) => formatDistanceToNowStrict(new Date(iso), { addSuffix: true })

function orderStats(summary: OrdersSummary, openTab: (tab: OrdersTab) => void): Stat[] {
  const { currency } = summary
  const totals = (t: Record<string, number>) => formatMoneyTotals(t, currency)
  const { pending, toShip, week } = summary
  // One currency as the number, any other beside it, as on the Money page: never added together.
  const { [week.dailyCurrency]: main = 0, ...otherSales } = week.soldTotals
  const daily = week.daily
  const top = Math.max(...daily, 1)

  return [
    {
      label: 'To confirm',
      value: pending.count,
      aside: pending.count ? totals(pending.totals) : undefined,
      hint: pending.oldestAt ? `Oldest placed ${ago(pending.oldestAt)}` : 'All caught up',
      tone: pending.count ? 'attention' : 'default',
      onClick: () => openTab('pending'),
    },
    {
      label: 'To ship',
      value: toShip.count,
      aside: toShip.count ? totals(toShip.totals) : undefined,
      hint: toShip.count ? 'Confirmed, not handed to the courier' : 'Nothing to send',
      onClick: () => openTab('confirmed'),
    },
    {
      label: 'Sales, last 7 days',
      value: formatMoney(main, week.dailyCurrency),
      aside: Object.keys(otherSales).length
        ? Object.entries(otherSales)
            .map(([c, n]) => `+ ${formatMoney(n, c)}`)
            .join(' ')
        : undefined,
      hint: `${week.sold} confirmed ${week.sold === 1 ? 'order' : 'orders'}`,
      phoneHint: `${week.sold} confirmed`,
      chart: (
        <span className="flex h-10 items-end gap-0.75 pb-0.5" role="img" aria-label="Sales per day this week">
          {daily.map((v, i) => (
            <span
              // biome-ignore lint/suspicious/noArrayIndexKey: one bar per weekday, in a fixed order
              key={i}
              title={formatMoney(v, week.dailyCurrency)}
              className={cn('w-1.5 rounded-xs', i === 6 ? 'bg-primary' : 'bg-primary/25')}
              style={{ height: `${Math.max(3, Math.round((v / top) * 36))}px` }}
            />
          ))}
        </span>
      ),
    },
    {
      label: 'Orders, last 7 days',
      value: week.count,
      hint: (
        <span className="flex items-center gap-2">
          <span className="flex h-1 max-w-30 flex-1 overflow-hidden rounded-full bg-muted">
            <span className="bg-primary" style={{ width: `${week.count ? (week.byAi / week.count) * 100 : 0}%` }} />
          </span>
          <span>
            {week.byAi} of {week.count} placed by the AI
          </span>
        </span>
      ),
      phoneHint: (
        <span>
          {week.byAi} of {week.count} by the AI
        </span>
      ),
    },
  ]
}

/** The table before anyone pages, sorts or filters: newest first. */
const FIRST_PAGE = {
  pagination: { pageIndex: 0, pageSize: PAGE_SIZE },
  sorting: [{ id: 'placed', desc: true }],
  columnFilters: [],
}

/** What Orders shows first, for its route loader; the table's first page only when the URL holds no table state. */
export function preloadOrders(
  queryClient: QueryClient,
  search: { status: Parameters<typeof ordersTableQuery>[1] | 'all' },
  tableInUrl: boolean,
) {
  prefetch(queryClient, ordersSummaryQuery, workspaceQuery, orderTagsQuery)
  if (!tableInUrl) {
    prefetch(
      queryClient,
      ordersTableQuery(toTableQuery(FIRST_PAGE), search.status === 'all' ? undefined : search.status),
    )
  }
}

export function Orders() {
  const { status, order: openNumber } = route.useSearch()
  const navigate = route.useNavigate()
  const queryClient = useQueryClient()
  const docked = useMediaQuery('(min-width: 1800px)')
  const phone = useIsMobile()
  const canUpdate = useAbility().can('update', 'Order')
  const { data: summary } = useQuery(ordersSummaryQuery)
  const { data: workspace } = useQuery(workspaceQuery)
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('')
  const [acting, setActing] = useState<{ order: OrderView; action: OrderAction } | null>(null)
  const [bulk, setBulk] = useState<{ kind: BulkKind; orders: OrderView[] } | null>(null)
  // One courier for the parcels shipped together; each order keeps the tracking it already has.
  const [bulkCourier, setBulkCourier] = useState('')
  // Orders read best grouped by day; once sorted by something else, groups would only break the list up.
  const [sort] = useQueryState('sort')
  // The server's count of matching orders, which sets how many pages the table has.
  const [rowCount, setRowCount] = useState(0)

  const setOpen = (number?: number) => navigate({ search: (prev) => ({ ...prev, order: number }), replace: true })
  const openTab = (tab: OrdersTab) => navigate({ search: (prev) => ({ ...prev, status: tab }) })
  const byStatus = summary?.byStatus ?? {}
  const count = (tab: OrdersTab) =>
    tab === 'all' ? Object.values(byStatus).reduce((n, c) => n + (c ?? 0), 0) : (byStatus[tab] ?? 0)
  const currency = summary?.currency ?? workspace?.currency ?? 'USD'

  const act = useCallback(
    (order: OrderView, action: OrderAction) => (e?: MouseEvent) => {
      e?.stopPropagation()
      setActing({ order, action })
    },
    [],
  )
  const { data: tagCounts = [] } = useQuery(orderTagsQuery)
  const tagNames = useMemo(() => tagCounts.map((t) => t.tag), [tagCounts])
  const columns = useMemo(() => orderColumns({ canUpdate, act, tags: tagNames }), [canUpdate, act, tagNames])
  const [rows, setRows] = useState<OrderView[]>([])
  const { table, state } = useDataTable({
    mode: 'server',
    pageCount: Math.max(1, Math.ceil(rowCount / PAGE_SIZE)),
    rowCount,
    data: rows,
    columns,
    getRowId: (o) => o.id,
    initialState: { ...FIRST_PAGE, columnPinning: { start: [], end: ['actions'] } },
  })
  const grouped = !sort || sort.includes('"placed"')
  const debounceSearch = useDebouncedCallback(
    (value: string) => {
      setQuery(value)
      table.setPageIndex(0)
    },
    { key: 'order-search', wait: 300 },
  )
  const {
    data: page,
    isPending,
    isFetching,
    error,
  } = useQuery(ordersTableQuery(toTableQuery(state, query), status === 'all' ? undefined : status))
  useEffect(() => {
    if (!page) return
    setRows(page.rows)
    setRowCount(page.rowCount)
  }, [page])
  const shown = page?.rows ?? []
  const { data: linked } = useQuery({
    ...orderByNumberQuery(openNumber),
    enabled: Boolean(openNumber) && !shown.some((o) => o.number === openNumber),
  })
  const open = shown.find((o) => o.number === openNumber) ?? linked ?? undefined
  const pageTotals = page?.totals ?? {}

  async function runBulk(kind: BulkKind, list: OrderView[]) {
    const fee = workspace?.deliveryFee ?? 0
    const failed: string[] = []
    for (const order of list) {
      const tracking = {
        courier: order.courier || bulkCourier.trim() || undefined,
        trackingNumber: order.trackingNumber || undefined,
        trackingUrl: order.trackingUrl || undefined,
      }
      const notify = order.conversationId ? defaultMessage(kind, order, order.deliveryFee || fee, tracking) : undefined
      try {
        await updateOrderStatus(
          order.id,
          kind,
          kind === 'confirm'
            ? { notify, deliveryFee: order.deliveryFee || fee }
            : kind === 'fulfill'
              ? { notify, ...tracking }
              : { notify },
        )
      } catch (err) {
        failed.push(`#${order.number}: ${err instanceof Error ? err.message : 'failed'}`)
      }
    }
    const done = list.length - failed.length
    if (done) toast.success(`${done} ${done === 1 ? 'order' : 'orders'} ${bulkDone[kind]}`)
    if (failed.length) toast.error(failed.join('\n'))
    table.resetRowSelection()
    void queryClient.invalidateQueries({ queryKey: ['orders'] })
    void queryClient.invalidateQueries({ queryKey: ['products'] })
    invalidateConversations(queryClient)
  }

  const brandNew = !isPending && count('all') === 0 && summary !== undefined
  const bulkPending = bulk?.orders.filter((o) => o.status === 'pending') ?? []
  const bulkOpen = bulk?.orders.filter((o) => o.status === 'pending' || o.status === 'confirmed') ?? []
  const bulkConfirmed = bulk?.orders.filter((o) => o.status === 'confirmed') ?? []
  const bulkList = bulk?.kind === 'confirm' ? bulkPending : bulk?.kind === 'fulfill' ? bulkConfirmed : bulkOpen
  const plural = (n: number) => `${n} ${n === 1 ? 'order' : 'orders'}`

  const detail = open && (
    <OrderDetail
      order={open}
      phone={phone}
      onClose={() => setOpen(undefined)}
      onAction={(a) => setActing({ order: open, action: a })}
    />
  )

  const emptyState = (
    <span className="flex flex-col items-center gap-1 py-6">
      <span className="font-medium text-foreground">
        {query ? 'No matching orders' : brandNew ? 'No orders yet' : 'Nothing here'}
      </span>
      <span className="max-w-105 text-pretty">
        {query
          ? `Nothing matches “${search}”.`
          : brandNew
            ? 'When a customer buys in chat, the AI places the order here for you to approve.'
            : emptyText[status]}
      </span>
    </span>
  )

  return (
    <div className="relative flex min-h-0 flex-1">
      <div className="@container/orders flex min-w-0 flex-1 flex-col overflow-y-auto text-[13px]">
        <PageHeader
          title="Orders"
          description="The AI places orders for you to confirm. Confirming takes the items off stock."
          actions={
            <>
              <ExportOrders status={status} />
              <NewOrderButton />
            </>
          }
        />

        {!summary && <Skeleton className="mx-4 mt-3 h-24 shrink-0 rounded-[10px] md:mx-6" />}
        {summary && count('all') > 0 && <StatStrip stats={orderStats(summary, openTab)} />}

        {!brandNew && (
          <div className="flex shrink-0 flex-col gap-2.5 px-4 pt-3 pb-2 md:flex-row md:items-center md:gap-3 md:px-6">
            <ViewTabs
              label="Order status"
              value={status}
              onChange={(tab) => {
                table.resetRowSelection()
                table.setPageIndex(0)
                openTab(tab)
              }}
              tabs={tabs.map((t) => ({ ...t, count: count(t.value), highlight: t.value === 'pending' }))}
              className="-mx-4 px-4 md:mx-0 md:px-0.5"
            />
            <span className="hidden flex-1 md:block" />
            <SearchInput
              label="Search orders"
              placeholder="Order #, customer, phone, item or tag"
              value={search}
              onChange={(value) => {
                setSearch(value)
                debounceSearch(value)
              }}
              className="md:w-70"
            />
          </div>
        )}
        <DataTableFilterChips table={table} className="px-4 pb-2 md:px-6" />

        {error && <p className="px-6 py-5 text-destructive">Could not load orders.</p>}

        {
          <>
            {/* Desktop: one table, grouped by day while sorted by date. */}
            <div className="hidden px-6 pb-6 @min-[900px]/orders:block">
              <DataTable
                table={table}
                aria-label="Orders"
                onRowClick={(o) => setOpen(o.number)}
                isRowActive={(o) => o.number === openNumber}
                onRowClose={() => setOpen(undefined)}
                groupBy={grouped ? (o) => periodLabel(o.createdAt) : undefined}
                renderGroup={(label, rows) => (
                  <span className="flex items-center gap-2">
                    <span className="font-semibold text-foreground">{label}</span>
                    <span className="text-muted-foreground">
                      {rows.length} {rows.length === 1 ? 'order' : 'orders'} ·{' '}
                      {formatMoneyTotals(totalsByCurrency(rows.filter((o) => o.status !== 'cancelled')), currency)}
                    </span>
                  </span>
                )}
                empty={emptyState}
                noun={['order', 'orders']}
                loading={isPending}
                pending={isFetching && !isPending}
                footerNote={
                  Object.values(pageTotals).some(Boolean)
                    ? `${formatMoneyTotals(pageTotals, currency)} in total`
                    : undefined
                }
              />
            </div>

            {/* Phones: one card per order, from the same filtered rows. */}
            <ul className="flex flex-col gap-2.5 px-4 pb-4 md:px-6 @min-[900px]/orders:hidden">
              {shown.length === 0 && <li className="py-10 text-center text-muted-foreground">{emptyState}</li>}
              {shown.map((o) => (
                <OrderCardMobile
                  key={o.id}
                  order={o}
                  canUpdate={canUpdate}
                  onOpen={() => setOpen(o.number)}
                  onAction={(a) => act(o, a)}
                />
              ))}
            </ul>
            <div className="h-18 shrink-0" />
          </>
        }
      </div>

      {docked && (
        <aside aria-label="Order details" className="flex w-110 shrink-0 flex-col border-s">
          {detail || (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-muted-foreground">
              <ShoppingBag className="size-5" />
              Select an order to see its items, delivery details and chat.
            </div>
          )}
        </aside>
      )}

      {!docked && (
        <Sheet open={Boolean(open)} onOpenChange={(value) => !value && setOpen(undefined)}>
          <SheetContent
            side={phone ? 'bottom' : 'right'}
            showCloseButton={false}
            className={cn(
              'gap-0 overflow-hidden p-0',
              phone ? 'top-10 rounded-t-2xl' : 'top-14 end-2 bottom-2 h-auto w-110 rounded-xl border sm:max-w-110',
            )}
          >
            <SheetTitle className="sr-only">Order {open && `#${open.number}`}</SheetTitle>
            <SheetDescription className="sr-only">Items, delivery details and history.</SheetDescription>
            {detail}
          </SheetContent>
        </Sheet>
      )}

      {/* Selected orders: one floating bar with what can be done to all of them. */}
      <table.Subscribe selector={(state) => state.rowSelection}>
        {() => {
          const picked = getVisibleSelectedRows(table).map((r) => r.original)
          if (picked.length === 0) return null
          const pending = picked.filter((o) => o.status === 'pending')
          const confirmed = picked.filter((o) => o.status === 'confirmed')
          const openOnes = picked.filter((o) => o.status === 'pending' || o.status === 'confirmed')
          // Sent ones too, until delivered: their slip carries the courier's tracking number, as the parcel's label.
          const packable = picked.filter((o) => o.status !== 'cancelled' && !o.deliveredAt)
          return (
            <div className="absolute start-1/2 bottom-5 z-20 hidden -translate-x-1/2 items-center gap-1.5 rounded-[10px] bg-foreground py-1.5 ps-3.5 pe-1.5 text-[13px] whitespace-nowrap text-background shadow-xl md:flex">
              <span className="font-medium">{picked.length} selected</span>
              <span className="me-2 opacity-70 tabular-nums">
                {formatMoneyTotals(totalsByCurrency(picked), currency)}
              </span>
              {packable.length > 0 && (
                <a
                  href={`/api/orders/packing?ids=${packable.map((o) => o.id).join(',')}`}
                  target="_blank"
                  rel="noopener"
                  className="inline-flex h-7 items-center gap-1.25 rounded-md px-2.5 font-medium opacity-85 hover:bg-background/10"
                >
                  <Printer className="size-3" />
                  Packing slips
                </a>
              )}
              {canUpdate && openOnes.length > 0 && (
                <button
                  type="button"
                  onClick={() => setBulk({ kind: 'cancel', orders: picked })}
                  className="h-7 rounded-md px-2.5 font-medium opacity-85 hover:bg-background/10"
                >
                  Cancel orders
                </button>
              )}
              {canUpdate && confirmed.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setBulkCourier('')
                    setBulk({ kind: 'fulfill', orders: picked })
                  }}
                  className={cn(
                    'inline-flex h-7 items-center gap-1.25 rounded-md px-2.5 font-medium',
                    pending.length ? 'opacity-85 hover:bg-background/10' : 'bg-primary text-primary-foreground',
                  )}
                >
                  <Truck className="size-3" />
                  Ship {confirmed.length}
                </button>
              )}
              {canUpdate && pending.length > 0 && (
                <button
                  type="button"
                  onClick={() => setBulk({ kind: 'confirm', orders: picked })}
                  className="inline-flex h-7 items-center gap-1.25 rounded-md bg-primary px-2.5 font-medium text-primary-foreground"
                >
                  <Check className="size-3" />
                  Confirm {pending.length}
                </button>
              )}
              <button
                type="button"
                onClick={() => table.resetRowSelection()}
                aria-label="Clear selection"
                className="flex size-7 items-center justify-center rounded-md opacity-70 hover:bg-background/10"
              >
                <X className="size-3.5" />
              </button>
            </div>
          )
        }}
      </table.Subscribe>

      {acting && <OrderActionDialog order={acting.order} action={acting.action} onClose={() => setActing(null)} />}

      <AlertDialog open={bulk !== null} onOpenChange={(value) => !value && setBulk(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {bulk?.kind === 'confirm'
                ? `Confirm ${plural(bulkPending.length)}?`
                : bulk?.kind === 'fulfill'
                  ? `Mark ${plural(bulkConfirmed.length)} as shipped?`
                  : `Cancel ${plural(bulkOpen.length)}?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {bulk?.kind === 'fulfill'
                ? 'Each customer gets the standard “on its way” message, with their tracking if the order has it.'
                : bulk?.kind === 'confirm'
                  ? `Takes ${bulkPending.reduce((n, o) => n + itemCount(o), 0)} items off stock${
                      workspace?.deliveryFee
                        ? `, adds your ${formatMoney(workspace.deliveryFee, currency)} delivery charge`
                        : ''
                    } and sends each customer the standard confirmation message.`
                  : 'Each customer gets a short cancellation message. Items from confirmed orders go back into stock.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {bulk?.kind === 'fulfill' && (
            <Input
              aria-label="Courier"
              placeholder="Courier · optional, e.g. DHL, Pathao"
              maxLength={80}
              value={bulkCourier}
              onChange={(e) => setBulkCourier(e.target.value)}
            />
          )}
          <AlertDialogFooter>
            <AlertDialogCancel>Back</AlertDialogCancel>
            <AlertDialogAction
              className={bulk?.kind === 'cancel' ? buttonVariants({ variant: 'destructive' }) : undefined}
              onClick={() => bulk && void runBulk(bulk.kind, bulkList)}
            >
              {bulk?.kind === 'confirm'
                ? 'Confirm orders'
                : bulk?.kind === 'fulfill'
                  ? 'Mark shipped'
                  : 'Cancel orders'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

type BulkKind = 'confirm' | 'fulfill' | 'cancel'
const bulkDone = { confirm: 'confirmed', fulfill: 'marked shipped', cancel: 'cancelled' } as const

type OrderColumnsOptions = {
  canUpdate: boolean
  /** Tags in use, for the Tags filter. */
  tags: string[]
  act: (order: OrderView, action: OrderAction) => (e?: MouseEvent) => void
}

const PAYMENT_OPTIONS = [
  { label: 'Paid', value: 'paid' },
  { label: 'Part paid', value: 'partial' },
  { label: 'Unpaid', value: 'unpaid' },
]

/** The orders table: what each column shows, sorts by and filters on. */
function orderColumns({ canUpdate, act, tags }: OrderColumnsOptions): ColumnDef<DataTableFeatures, OrderView>[] {
  const head =
    (label: string) =>
    ({ column }: { column: Column<DataTableFeatures, OrderView> }) => (
      <DataTableColumnHeader column={column} label={label} />
    )
  return [
    getDataTableSelectColumn<OrderView>(),
    {
      id: 'number',
      accessorKey: 'number',
      header: head('Order'),
      size: 92,
      meta: { label: 'Order #', variant: 'number' },
      enableColumnFilter: true,
      cell: ({ row }) => (
        <span className="flex items-baseline gap-1.5">
          <span className="font-mono text-[12.5px] font-medium text-foreground">#{row.original.number}</span>
          {row.original.createdBy === 'ai' && <AiTag />}
        </span>
      ),
    },
    {
      id: 'customer',
      accessorFn: (o) => orderCustomer(o),
      header: head('Customer'),
      size: 220,
      meta: { label: 'Customer', variant: 'text' },
      enableColumnFilter: true,
      cell: ({ row }) => {
        const o = row.original
        const name = orderCustomer(o)
        return (
          <span className="flex min-w-0 items-center gap-2.5">
            <ContactAvatar
              name={name}
              channel={o.channel ?? undefined}
              size="sm"
              className="[&>span:first-child]:size-7"
            />
            <span className="flex min-w-0 flex-col leading-tight">
              <span className="truncate font-medium text-foreground">{name}</span>
              <span className="truncate font-mono text-[11.5px] text-muted-foreground">
                {o.phone ?? o.contact.phone}
              </span>
            </span>
          </span>
        )
      },
    },
    {
      id: 'items',
      accessorFn: (o) => itemsText(o),
      header: 'Items',
      enableSorting: false,
      size: 300,
      cell: ({ row }) => {
        const o = row.original
        const [first, ...rest] = o.lines
        if (!first) return null
        return (
          <span className="flex min-w-0 items-center gap-2">
            <Thumbs order={o} size="size-6" />
            <span className="truncate">
              {first.quantity > 1 && <span className="text-muted-foreground">{first.quantity} × </span>}
              {lineName(first)}
              {rest.length > 0 && <span className="text-muted-foreground"> +{rest.length}</span>}
            </span>
          </span>
        )
      },
    },
    {
      id: 'tags',
      accessorKey: 'tags',
      header: 'Tags',
      enableSorting: false,
      size: 150,
      meta: { label: 'Tags', variant: 'multiSelect', options: tags.map((t) => ({ label: t, value: t })) },
      enableColumnFilter: true,
      cell: ({ row }) => {
        const [first, ...rest] = row.original.tags
        if (!first) return null
        return (
          <span className="flex min-w-0 items-center gap-1">
            <OrderTag tag={first} />
            {rest.length > 0 && <span className="text-xs text-muted-foreground">+{rest.length}</span>}
          </span>
        )
      },
    },
    {
      id: 'deliverTo',
      accessorFn: (o) => deliverTo(o).city,
      header: head('Deliver to'),
      size: 170,
      meta: { label: 'Deliver to', variant: 'text' },
      enableColumnFilter: true,
      cell: ({ row }) => {
        const place = deliverTo(row.original)
        return (
          <span className="block truncate">
            {place.area}
            {place.city && place.city !== place.area && <span className="text-muted-foreground">, {place.city}</span>}
          </span>
        )
      },
    },
    {
      id: 'payment',
      accessorKey: 'paymentStatus',
      header: head('Payment'),
      size: 172,
      meta: { label: 'Payment', variant: 'multiSelect', options: PAYMENT_OPTIONS },
      enableColumnFilter: true,
      cell: ({ row }) => {
        const pay = paymentInfo(row.original)
        return (
          <span className="flex min-w-0 items-center gap-1.5" title={pay.note}>
            <span
              className={cn('size-1.5 shrink-0 rounded-full', pay.paid ? 'bg-success' : 'bg-faint-foreground/60')}
            />
            <span className="truncate">{pay.label}</span>
            <CareMark order={row.original} />
          </span>
        )
      },
    },
    {
      id: 'total',
      accessorKey: 'total',
      header: ({ column }) => <DataTableColumnHeader column={column} label="Total" align="end" />,
      size: 120,
      meta: { label: 'Total', variant: 'number' },
      enableColumnFilter: true,
      cell: ({ row }) => {
        const o = row.original
        return (
          <span
            className={cn(
              'block text-end whitespace-nowrap tabular-nums',
              o.status === 'cancelled' ? 'text-muted-foreground line-through' : 'font-medium text-foreground',
            )}
          >
            {formatMoney(o.total, o.currency)}
          </span>
        )
      },
    },
    {
      id: 'status',
      accessorKey: 'status',
      header: head('Status'),
      size: 116,
      cell: ({ row }) => <StatusPill status={orderStage(row.original)} />,
    },
    {
      id: 'placed',
      accessorKey: 'createdAt',
      header: head('Placed'),
      size: 110,
      meta: { label: 'Placed', variant: 'dateRange' },
      enableColumnFilter: true,
      cell: ({ row }) => <span className="whitespace-nowrap text-muted-foreground">{ago(row.original.createdAt)}</span>,
    },
    {
      id: 'actions',
      size: 196,
      enableSorting: false,
      enableHiding: false,
      cell: ({ row }) => {
        const o = row.original
        return (
          <span className="flex justify-end gap-1">
            {canUpdate && o.status === 'pending' && (
              <>
                <Button size="xs" variant="outline" className="h-7 px-2.25" onClick={act(o, 'cancel')}>
                  Cancel
                </Button>
                <Button size="xs" className="h-7 px-2.5" onClick={act(o, 'confirm')}>
                  <Check data-icon="inline-start" />
                  Confirm
                </Button>
              </>
            )}
            {canUpdate && o.status === 'confirmed' && (
              <Button size="xs" variant="outline" className="h-7 px-2.25" onClick={act(o, 'fulfill')}>
                <Truck data-icon="inline-start" />
                Mark shipped
              </Button>
            )}
          </span>
        )
      },
    },
  ]
}

function PlacedBy({ order }: { order: OrderView }) {
  if (order.createdBy === 'ai') return <AiTag />
  return <span className="text-xs text-muted-foreground">{order.createdBy === 'user' ? 'Staff' : 'Customer'}</span>
}

function Thumbs({ order, size }: { order: OrderView; size: string }) {
  return (
    <span className="flex shrink-0">
      {order.lines.slice(0, 3).map((l, i) => (
        <ProductThumb
          key={l.id}
          name={l.productName}
          src={l.image}
          className={cn(size, 'shadow-[0_0_0_2px_var(--background)]', i > 0 && '-ms-2')}
        />
      ))}
    </span>
  )
}

function ItemsCell({ order, thumb }: { order: OrderView; thumb: string }) {
  const [first, ...rest] = order.lines
  if (!first) return null
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <Thumbs order={order} size={thumb} />
      <span className="flex min-w-0 flex-col">
        <span className="truncate">
          {first.quantity > 1 && <span className="text-muted-foreground">{first.quantity} × </span>}
          {lineName(first)}
        </span>
        <span className="text-xs text-muted-foreground">
          {itemsText(order)}
          {rest.length > 0 && <span className="font-medium text-foreground"> · +{rest.length} more</span>}
        </span>
      </span>
    </span>
  )
}

function OrderCardMobile({
  order,
  canUpdate,
  onOpen,
  onAction,
}: {
  order: OrderView
  canUpdate: boolean
  onOpen: () => void
  onAction: (action: OrderAction) => (e?: MouseEvent) => void
}) {
  const name = orderCustomer(order)
  const pay = paymentInfo(order)
  const cancelled = order.status === 'cancelled'
  return (
    <li className={cn('overflow-hidden rounded-xl border bg-background', cancelled && 'text-muted-foreground')}>
      <button type="button" onClick={onOpen} className="flex w-full flex-col gap-2.5 px-3.5 py-3 text-start">
        <span className="flex items-center gap-2">
          <span className="font-semibold text-foreground tabular-nums">#{order.number}</span>
          <PlacedBy order={order} />
          <span className="text-xs text-muted-foreground">· {ago(order.createdAt)}</span>
          <StatusPill status={orderStage(order)} className="ms-auto" />
        </span>
        <span className="flex items-center gap-2.5">
          <ContactAvatar
            name={name}
            channel={order.channel ?? undefined}
            size="md"
            className="[&>span:first-child]:size-8.5"
          />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate font-medium text-foreground">{name}</span>
            <span className="font-mono text-[11.5px] text-muted-foreground">{order.phone ?? order.contact.phone}</span>
          </span>
          <span className="flex flex-col items-end">
            <span
              className={cn(
                'font-semibold whitespace-nowrap tabular-nums',
                cancelled ? 'line-through' : 'text-foreground',
              )}
            >
              {formatMoney(order.total, order.currency)}
            </span>
            <span className="flex items-center gap-1 text-xs text-muted-foreground">
              <CareMark order={order} />
              {pay.label}
            </span>
          </span>
        </span>
        <ItemsCell order={order} thumb="size-8 rounded-[7px]" />
      </button>
      {canUpdate && order.status === 'pending' && (
        <div className="grid grid-cols-2 border-t">
          <button
            type="button"
            onClick={onAction('cancel')}
            className="h-11.5 text-sm font-medium text-muted-foreground"
          >
            Cancel order
          </button>
          <button
            type="button"
            onClick={onAction('confirm')}
            className="flex h-11.5 items-center justify-center gap-1.5 border-s bg-primary/10 text-sm font-semibold text-primary"
          >
            <Check className="size-4" />
            Confirm
          </button>
        </div>
      )}
      {canUpdate && order.status === 'confirmed' && (
        <button
          type="button"
          onClick={onAction('fulfill')}
          className="flex h-11.5 items-center justify-center gap-1.5 border-t text-sm font-semibold text-primary"
        >
          <Truck className="size-4" />
          Mark shipped
        </button>
      )}
    </li>
  )
}

/** A cash-on-delivery order the shop's past orders give a reason for care about; the order shows why. */
function CareMark({ order }: { order: OrderView }) {
  const care = order.codChecks.filter((c) => c.kind === 'care')
  if (!care.length) return null
  const why = care.map((c) => c.text).join(' · ')
  return (
    <span title={why} className="inline-flex shrink-0 text-warning-foreground">
      <ShieldAlert className="size-3.5" aria-hidden="true" />
      <span className="sr-only">{why}</span>
    </span>
  )
}
