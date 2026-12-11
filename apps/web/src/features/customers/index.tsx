import { type ContactListItem, CUSTOMER_STAGE_LABELS, formatMoneyTotals } from '@harbor/shared'
import { useDebouncedCallback } from '@tanstack/react-pacer'
import { type QueryClient, useQuery } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import type { Column, ColumnDef } from '@tanstack/react-table'
import { differenceInCalendarDays, format } from 'date-fns'
import { Download, Megaphone, MoreHorizontal, Plus, SlidersHorizontal, Star, Upload, Users } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { SearchInput } from '@/components/data/search-input'
import { type Stat, StatStrip } from '@/components/data/stat-strip'
import { ViewTabs } from '@/components/data/view-tabs'
import { DataTable } from '@/components/data-table/data-table'
import { DataTableColumnHeader, DataTableFilterChips } from '@/components/data-table/data-table-column-header'
import { PageHeader } from '@/components/layout/page-header'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Skeleton } from '@/components/ui/skeleton'
import { useAbility } from '@/hooks/use-ability'
import { useDataTable } from '@/hooks/use-data-table'
import { contactsQuery, labelsQuery, workspaceQuery } from '@/lib/api'
import type { DataTableFeatures } from '@/lib/data-table-features'
import { toTableQuery } from '@/lib/data-table-query'
import { prefetch } from '@/lib/prefetch'
import { cn } from '@/lib/utils'
import { ContactAvatar, contactLabel, shortTime } from '../inbox/channel'
import { LabelChip, useLabelColors } from '../inbox/pickers'
import { AddCustomerDialog } from './add-customer'
import { displayPhone } from './csv'
import { CustomerSheet } from './customer-sheet'
import { DuplicatesDialog } from './duplicates-dialog'
import { GroupRulesDialog } from './group-rules-dialog'
import { ImportDialog } from './import-dialog'
import { STAGE_DOT } from './insights-card'

const route = getRouteApi('/_authenticated/customers/')

const EXTRA_TABS = {
  due_soon: 'Due this week',
  regular: 'Regular',
  new: 'New',
  one_time: 'Bought once',
  lapsed: 'Lapsed',
  window_shopper: 'Window shoppers',
  buyers: 'Buyers',
} as const

const PAGE_SIZE = 50

/** The table before anyone pages, sorts or filters. */
const FIRST_PAGE = { pagination: { pageIndex: 0, pageSize: PAGE_SIZE }, sorting: [], columnFilters: [] }

/** What Customers shows first, for its route loader; the table's first page only when the URL holds no table state. */
export function preloadCustomers(
  queryClient: QueryClient,
  segment: Parameters<typeof contactsQuery>[0]['segment'],
  tableInUrl: boolean,
) {
  prefetch(queryClient, labelsQuery, workspaceQuery)
  if (!tableInUrl) prefetch(queryClient, contactsQuery({ segment, table: toTableQuery(FIRST_PAGE) }))
}

export function Customers() {
  const search = route.useSearch()
  const navigate = route.useNavigate()
  const ability = useAbility()
  const [text, setText] = useState('')
  const [query, setQuery] = useState('')
  const [dialog, setDialog] = useState<'add' | 'import' | 'rules' | 'duplicates' | null>(null)
  const { data: labels = [] } = useQuery(labelsQuery)
  const { data: workspace } = useQuery(workspaceQuery)
  const currency = workspace?.currency ?? 'USD'
  const set = (next: Partial<typeof search>) =>
    void navigate({ search: (prev) => ({ ...prev, ...next }), replace: true })

  const [rows, setRows] = useState<ContactListItem[]>([])
  const [rowCount, setRowCount] = useState(0)
  const columns = useMemo(() => customerColumns({ currency, labels: labels.map((l) => l.name) }), [currency, labels])
  const { table, state } = useDataTable({
    mode: 'server',
    pageCount: Math.max(1, Math.ceil(rowCount / PAGE_SIZE)),
    rowCount,
    data: rows,
    columns,
    getRowId: (c) => c.id,
    initialState: FIRST_PAGE,
  })
  const debounceSearch = useDebouncedCallback(
    (value: string) => {
      setQuery(value)
      table.setPageIndex(0)
    },
    { key: 'customer-search', wait: 300 },
  )
  const { data, isPending, isFetching, error } = useQuery(
    contactsQuery({ segment: search.segment, table: toTableQuery(state, query) }),
  )
  useEffect(() => {
    if (!data) return
    setRows(data.items)
    setRowCount(data.total)
  }, [data])
  const pickSegment = (segment: typeof search.segment) => {
    table.setPageIndex(0)
    set({ segment })
  }

  const stats = data?.stats
  const compact = (totals: Record<string, number>) =>
    formatMoneyTotals(
      totals,
      currency,
      (amount, code) =>
        `${code} ${new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(amount)}`,
    )
  const some = (totals: Record<string, number>) => Object.values(totals).some(Boolean)
  const statCells: Stat[] = stats
    ? [
        {
          label: 'Customers',
          value: stats.all,
          hint: `${stats.newThisMonth} new this month · ${stats.buyers} have ordered`,
          phoneHint: `+${stats.newThisMonth} this month`,
          onClick: () => pickSegment('all'),
        },
        {
          label: 'VIP',
          value: stats.groups.vip,
          aside: some(stats.vipSpent) ? compact(stats.vipSpent) : undefined,
          hint: 'Your best customers, by spend and orders',
          phoneHint: 'Best customers',
          onClick: () => pickSegment('vip'),
        },
        {
          label: 'At risk',
          value: stats.groups.at_risk,
          hint: some(stats.atRiskValue)
            ? `Late for their next order · usually worth ${compact(stats.atRiskValue)}`
            : 'Late for their usual next order',
          phoneHint: 'Late to reorder',
          tone: stats.groups.at_risk ? 'warning' : 'default',
          onClick: () => pickSegment('at_risk'),
        },
        {
          label: 'Due this week',
          value: stats.groups.due_soon,
          hint: 'Likely to order in the next 7 days',
          phoneHint: 'Ordering soon',
          onClick: () => pickSegment('due_soon'),
        },
      ]
    : []

  const narrowed = Boolean(query) || search.segment !== 'all' || state.columnFilters.length > 0
  const emptyState = (
    <span className="flex flex-col items-center gap-1 py-6">
      <span className="font-medium text-foreground">{narrowed ? 'No customers match' : 'No customers yet'}</span>
      <span className="max-w-100 text-pretty">
        {narrowed
          ? 'Try another search, group or filter.'
          : 'Customers appear when they message you. You can also add them or import a CSV.'}
      </span>
    </span>
  )
  const shown = data?.items ?? []

  return (
    <div className="@container/customers flex min-h-0 flex-1 flex-col overflow-y-auto text-[13px]">
      <PageHeader
        title="Customers"
        description="Everyone who has chatted with you or been added."
        actions={
          <div className="flex gap-2">
            <Button asChild variant="outline" className="md:hidden">
              <Link to="/broadcasts" aria-label="Broadcasts">
                <Megaphone />
              </Link>
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="icon" aria-label="More" className="max-md:hidden">
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem asChild>
                  <a href="/api/contacts/export.csv" download>
                    <Download />
                    Export CSV
                  </a>
                </DropdownMenuItem>
                {ability.can('create', 'Contact') && (
                  <DropdownMenuItem onClick={() => setDialog('import')}>
                    <Upload />
                    Import CSV
                  </DropdownMenuItem>
                )}
                {ability.can('update', 'Contact') && (
                  <DropdownMenuItem onClick={() => setDialog('duplicates')}>
                    <Users />
                    Find duplicates
                  </DropdownMenuItem>
                )}
                {ability.can('update', 'Workspace') && (
                  <DropdownMenuItem onClick={() => setDialog('rules')}>
                    <SlidersHorizontal />
                    Group rules
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
            {ability.can('create', 'Contact') && (
              <Button onClick={() => setDialog('add')} className="max-md:h-10">
                <Plus data-icon="inline-start" />
                <span className="md:hidden">Add</span>
                <span className="max-md:hidden">Add customer</span>
              </Button>
            )}
          </div>
        }
      />

      {!stats ? (
        <Skeleton className="mx-4 mt-3 h-24 shrink-0 rounded-[10px] md:mx-6" />
      ) : (
        <StatStrip stats={statCells} />
      )}
      {stats && (
        // Boom's pipeline, worked out from orders and chats: nobody moves a customer between columns by hand.
        <nav
          aria-label="Pipeline"
          className="flex flex-wrap items-center gap-x-1.5 gap-y-1 px-4 pt-3 text-[13px] md:px-6"
        >
          {(
            [
              ['leads', 'Leads', stats.leads],
              ['new', 'New', stats.groups.new],
              ['regular', 'Regular', stats.groups.regular],
              ['at_risk', 'At risk', stats.groups.at_risk],
              ['lapsed', 'Lapsed', stats.groups.lapsed],
            ] as const
          ).map(([segment, label, count], i) => (
            <span key={segment} className="flex items-center gap-1.5">
              {i > 0 && <span className="text-faint-foreground">{i < 3 ? '→' : '·'}</span>}
              <button
                type="button"
                onClick={() => pickSegment(segment)}
                className={cn(
                  'rounded-md px-1.5 py-0.5 hover:bg-muted',
                  search.segment === segment ? 'text-foreground' : 'text-muted-foreground',
                )}
              >
                {label} <span className="tabular-nums">{count}</span>
              </button>
            </span>
          ))}
        </nav>
      )}

      <div className="flex shrink-0 flex-col gap-2.5 px-4 pt-3 pb-2 md:flex-row md:items-center md:gap-3 md:px-6">
        <ViewTabs
          label="Customer group"
          value={search.segment}
          onChange={pickSegment}
          tabs={[
            { value: 'all', label: 'All', count: stats?.all },
            { value: 'vip', label: 'VIP', count: stats?.groups.vip },
            { value: 'at_risk', label: 'At risk', count: stats?.groups.at_risk },
            { value: 'leads', label: 'Leads', count: stats?.leads },
            // Groups without a tab (from a tile or a link) show as one while picked.
            ...(search.segment in EXTRA_TABS
              ? [{ value: search.segment, label: EXTRA_TABS[search.segment as keyof typeof EXTRA_TABS] }]
              : []),
          ]}
          className="-mx-4 px-4 md:mx-0 md:px-0.5"
        />
        <span className="hidden flex-1 md:block" />
        <SearchInput
          label="Search customers"
          placeholder="Name, phone or email"
          value={text}
          onChange={(value) => {
            setText(value)
            debounceSearch(value)
          }}
          className="md:w-70"
        />
      </div>
      <DataTableFilterChips table={table} className="px-4 pb-2 md:px-6" />

      {error && <p className="px-6 py-5 text-destructive">Could not load customers.</p>}

      {/* Desktop: the table. */}
      <div className="hidden px-6 pb-6 @min-[960px]/customers:block">
        <DataTable
          table={table}
          aria-label="Customers"
          onRowClick={(c) => set({ customer: c.id })}
          isRowActive={(c) => c.id === search.customer}
          onRowClose={() => set({ customer: undefined })}
          empty={emptyState}
          noun={['customer', 'customers']}
          loading={isPending}
          pending={isFetching && !isPending}
        />
      </div>

      {/* Phones: one card per customer, from the same page of results. */}
      <ul className="flex flex-col divide-y border-y @min-[960px]/customers:hidden">
        {shown.length === 0 && !isPending && <li className="py-10 text-center text-muted-foreground">{emptyState}</li>}
        {shown.map((c) => (
          <CustomerCard key={c.id} customer={c} currency={currency} onOpen={() => set({ customer: c.id })} />
        ))}
      </ul>
      <div className="h-12 shrink-0" />

      <CustomerSheet
        customer={shown.find((c) => c.id === search.customer)}
        contactId={search.customer}
        onClose={() => set({ customer: undefined })}
      />
      <AddCustomerDialog open={dialog === 'add'} onOpenChange={(o) => setDialog(o ? 'add' : null)} />
      <ImportDialog open={dialog === 'import'} onOpenChange={(o) => setDialog(o ? 'import' : null)} />
      <GroupRulesDialog open={dialog === 'rules'} onOpenChange={(o) => setDialog(o ? 'rules' : null)} />
      <DuplicatesDialog open={dialog === 'duplicates'} onOpenChange={(o) => setDialog(o ? 'duplicates' : null)} />
    </div>
  )
}

const STAGE_OPTIONS = (Object.keys(CUSTOMER_STAGE_LABELS) as (keyof typeof CUSTOMER_STAGE_LABELS)[]).map((s) => ({
  label: CUSTOMER_STAGE_LABELS[s],
  value: s,
}))
const CHANNEL_OPTIONS = [
  { label: 'WhatsApp', value: 'whatsapp' },
  { label: 'Instagram', value: 'instagram' },
  { label: 'Messenger', value: 'messenger' },
  { label: 'Email', value: 'email' },
  { label: 'Website chat', value: 'widget' },
]

/** The customers table: what each column shows, sorts by and filters on (filtered on the server). */
function customerColumns({
  currency,
  labels,
}: {
  currency: string
  labels: string[]
}): ColumnDef<DataTableFeatures, ContactListItem>[] {
  const head =
    (label: string, align: 'start' | 'end' = 'start') =>
    ({ column }: { column: Column<DataTableFeatures, ContactListItem> }) => (
      <DataTableColumnHeader column={column} label={label} align={align} />
    )
  return [
    {
      id: 'name',
      accessorKey: 'name',
      header: head('Customer'),
      size: 300,
      meta: { label: 'Name', variant: 'text' },
      enableColumnFilter: true,
      cell: ({ row }) => <Who customer={row.original} />,
    },
    {
      id: 'channels',
      accessorKey: 'channels',
      header: head('Channels'),
      size: 120,
      enableSorting: false,
      meta: { label: 'Channels', variant: 'multiSelect', options: CHANNEL_OPTIONS },
      enableColumnFilter: true,
      cell: ({ row }) => (
        <span className="truncate text-muted-foreground">
          {row.original.channels.map((ch) => CHANNEL_OPTIONS.find((o) => o.value === ch)?.label ?? ch).join(', ') ||
            '—'}
        </span>
      ),
    },
    {
      id: 'stage',
      accessorKey: 'stage',
      header: head('Stage'),
      size: 170,
      meta: { label: 'Stage', variant: 'multiSelect', options: STAGE_OPTIONS },
      enableColumnFilter: true,
      cell: ({ row }) => <Stage customer={row.original} />,
    },
    {
      id: 'labels',
      accessorKey: 'labels',
      header: head('Labels'),
      size: 200,
      enableSorting: false,
      meta: { label: 'Labels', variant: 'multiSelect', options: labels.map((l) => ({ label: l, value: l })) },
      enableColumnFilter: true,
      cell: ({ row }) => <Labels labels={row.original.labels} max={3} />,
    },
    {
      id: 'orders',
      accessorKey: 'orders',
      header: head('Orders', 'end'),
      size: 90,
      meta: { label: 'Orders', variant: 'number' },
      enableColumnFilter: true,
      cell: ({ row }) => (
        <span className="block text-end tabular-nums">
          {row.original.orders || <span className="text-faint-foreground">0</span>}
        </span>
      ),
    },
    {
      id: 'spent',
      accessorKey: 'spent',
      header: head('Spent', 'end'),
      size: 130,
      meta: { label: 'Spent', variant: 'number' },
      enableColumnFilter: true,
      cell: ({ row }) => (
        <span className="block text-end whitespace-nowrap tabular-nums">
          {row.original.spent ? (
            formatMoneyTotals(row.original.spentByCurrency, currency)
          ) : (
            <span className="text-faint-foreground">—</span>
          )}
        </span>
      ),
    },
    {
      id: 'lastMessage',
      accessorKey: 'lastMessageAt',
      header: head('Last message', 'end'),
      size: 130,
      meta: { label: 'Last message', variant: 'dateRange' },
      enableColumnFilter: true,
      cell: ({ row }) => (
        <span className="block text-end text-muted-foreground tabular-nums">
          {row.original.lastMessageAt ? shortTime(row.original.lastMessageAt) : '—'}
        </span>
      ),
    },
  ]
}

/** Stage with VIP, and when their next order is due (or how late it is). */
function Stage({ customer: c, inline = false }: { customer: ContactListItem; inline?: boolean }) {
  if (!c.stage) return <span className="text-faint-foreground">—</span>
  const due = c.nextDueAt ? new Date(c.nextDueAt) : null
  const late = due && due.getTime() < Date.now() ? differenceInCalendarDays(new Date(), due) : null
  const when = c.stage === 'lapsed' || !due ? null : late ? `${late}d late` : `next ~${format(due, 'd MMM')}`
  return (
    <span className={cn('flex min-w-0', inline ? 'items-center gap-2' : 'flex-col gap-0.5')}>
      <span className="flex items-center gap-1.5 text-foreground">
        <span className={cn('size-1.5 shrink-0 rounded-full', STAGE_DOT[c.stage])} />
        <span className="truncate">{CUSTOMER_STAGE_LABELS[c.stage]}</span>
        {c.vip && (
          <span className="flex shrink-0 items-center gap-0.5 text-xs font-medium text-warning-foreground">
            <Star className="size-3 fill-current" />
            VIP
          </span>
        )}
      </span>
      {when && (
        <span className={cn('text-xs tabular-nums', late ? 'text-warning-foreground' : 'text-muted-foreground')}>
          {when}
        </span>
      )}
    </span>
  )
}

function Labels({ labels, max }: { labels: string[]; max: number }) {
  const colorFor = useLabelColors()
  return (
    <span className="flex min-w-0 flex-wrap gap-1">
      {labels.slice(0, max).map((l) => (
        <LabelChip key={l} name={l} color={colorFor(l)} />
      ))}
      {labels.length > max && <span className="text-xs text-muted-foreground">+{labels.length - max}</span>}
    </span>
  )
}

function Who({ customer: c }: { customer: ContactListItem }) {
  const name = contactLabel(c)
  return (
    <span className="flex min-w-0 items-center gap-3">
      <ContactAvatar name={name} channel={c.channels[0]} />
      <span className="flex min-w-0 flex-col">
        <span className="flex items-center gap-1.5">
          <span className="truncate font-medium text-foreground">{c.name ?? 'Unknown'}</span>
          {c.optedOut && (
            <span className="shrink-0 rounded-[5px] bg-muted px-1.5 text-[11px] leading-[18px] text-muted-foreground">
              No broadcasts
            </span>
          )}
        </span>
        <span className="truncate text-muted-foreground">
          {[displayPhone(c.phone), c.email].filter(Boolean).join(' · ') || '—'}
        </span>
      </span>
    </span>
  )
}

function CustomerCard({
  customer: c,
  currency,
  onOpen,
}: {
  customer: ContactListItem
  currency: string
  onOpen: () => void
}) {
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="flex w-full flex-col gap-2 px-4 py-3 text-start active:bg-accent"
      >
        <span className="flex items-center gap-3">
          <span className="min-w-0 flex-1">
            <Who customer={c} />
          </span>
          <span className="shrink-0 text-xs text-muted-foreground">
            {c.lastMessageAt ? shortTime(c.lastMessageAt) : ''}
          </span>
        </span>
        <span className="flex items-center gap-2 ps-12">
          <Stage customer={c} inline />
          {c.orders > 0 && (
            <span className="text-xs text-muted-foreground">
              {c.orders} {c.orders === 1 ? 'order' : 'orders'} · {formatMoneyTotals(c.spentByCurrency, currency)}
            </span>
          )}
        </span>
        {c.labels.length > 0 && (
          <span className="ps-12">
            <Labels labels={c.labels} max={4} />
          </span>
        )}
      </button>
    </li>
  )
}
