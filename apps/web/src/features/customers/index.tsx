import { type ContactListItem, type ContactSort, CUSTOMER_STAGE_LABELS, formatMoney } from '@omni/shared'
import { useQuery } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import { differenceInCalendarDays, format } from 'date-fns'
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Megaphone,
  MoreHorizontal,
  Plus,
  SlidersHorizontal,
  Star,
  Upload,
  Users,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { SearchInput } from '@/components/data/search-input'
import { type Stat, StatStrip } from '@/components/data/stat-strip'
import { ViewTabs } from '@/components/data/view-tabs'
import { PageHeader } from '@/components/layout/page-header'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { useAbility } from '@/hooks/use-ability'
import { contactsQuery, labelsQuery, workspaceQuery } from '@/lib/api'
import { cn } from '@/lib/utils'
import { ContactAvatar, contactLabel, shortTime } from '../inbox/channel'
import { LabelChip, useLabelColors } from '../inbox/pickers'
import { AddCustomerDialog } from './add-customer'
import { displayPhone } from './csv'
import { CustomerSheet } from './customer-sheet'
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

// Columns: customer, stage, labels, orders, spent, last message.
const ROW_GRID =
  'grid items-center gap-x-4 grid-cols-[minmax(220px,1.4fr)_150px_minmax(140px,1fr)_64px_120px_110px] @min-[1400px]/customers:grid-cols-[minmax(280px,1.4fr)_180px_minmax(200px,1.2fr)_80px_140px_130px]'

export function Customers() {
  const search = route.useSearch()
  const navigate = route.useNavigate()
  const ability = useAbility()
  const [text, setText] = useState(search.q ?? '')
  const [dialog, setDialog] = useState<'add' | 'import' | 'rules' | null>(null)
  const filters = { segment: search.segment, sort: search.sort, label: search.label, q: search.q, page: search.page }
  const { data, isPending, error } = useQuery(contactsQuery(filters))
  const { data: labels = [] } = useQuery(labelsQuery)
  const { data: workspace } = useQuery(workspaceQuery)
  const currency = workspace?.currency ?? 'USD'
  const set = (next: Partial<typeof search>) =>
    void navigate({ search: (prev) => ({ ...prev, page: undefined, ...next }), replace: true })

  // Typing searches after a short pause instead of on every key.
  useEffect(() => {
    const id = setTimeout(() => {
      if ((search.q ?? '') !== text.trim()) set({ q: text.trim() || undefined })
    }, 250)
    return () => clearTimeout(id)
  })

  const stats = data?.stats
  const compact = (amount: number) =>
    `${currency} ${new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(amount)}`
  const statCells: Stat[] = stats
    ? [
        {
          label: 'Customers',
          value: stats.all,
          hint: `${stats.newThisMonth} new this month · ${stats.buyers} have ordered`,
          phoneHint: `+${stats.newThisMonth} this month`,
          onClick: () => set({ segment: 'all' }),
        },
        {
          label: 'VIP',
          value: stats.groups.vip,
          aside: stats.vipSpent ? compact(stats.vipSpent) : undefined,
          hint: 'Your best customers, by spend and orders',
          phoneHint: 'Best customers',
          onClick: () => set({ segment: 'vip' }),
        },
        {
          label: 'At risk',
          value: stats.groups.at_risk,
          hint: stats.atRiskValue
            ? `Late for their next order · usually worth ${compact(stats.atRiskValue)}`
            : 'Late for their usual next order',
          phoneHint: 'Late to reorder',
          tone: stats.groups.at_risk ? 'warning' : 'default',
          onClick: () => set({ segment: 'at_risk' }),
        },
        {
          label: 'Due this week',
          value: stats.groups.due_soon,
          hint: 'Likely to order in the next 7 days',
          phoneHint: 'Ordering soon',
          onClick: () => set({ segment: 'due_soon', sort: 'due' }),
        },
      ]
    : []

  const page = search.page ?? 1
  const total = data?.total ?? 0
  const pageSize = data?.pageSize ?? 50
  const from = total ? (page - 1) * pageSize + 1 : 0
  const to = Math.min(page * pageSize, total)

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

      {isPending && !data ? <Skeleton className="mx-4 h-24 rounded-[10px] md:mx-7" /> : <StatStrip stats={statCells} />}

      <div className="sticky top-0 z-10 flex shrink-0 flex-col gap-2.5 bg-background px-4 pt-3 pb-2.5 md:flex-row md:items-center md:gap-3 md:px-7 md:pt-4 md:pb-3">
        <ViewTabs
          label="Customer group"
          value={search.segment}
          onChange={(segment) => set({ segment })}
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
        {ability.can('update', 'Workspace') && (
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Group rules"
            title="Group rules"
            onClick={() => setDialog('rules')}
            className="text-muted-foreground max-md:hidden"
          >
            <SlidersHorizontal />
          </Button>
        )}
        <Select value={search.label ?? 'any'} onValueChange={(v) => set({ label: v === 'any' ? undefined : v })}>
          <SelectTrigger size="sm" aria-label="Filter by label" className="md:w-44">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="any">Any label</SelectItem>
            {labels.map((l) => (
              <SelectItem key={l.id} value={l.name}>
                {l.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={search.sort ?? 'recent'}
          onValueChange={(v) => set({ sort: v === 'recent' ? undefined : (v as ContactSort) })}
        >
          <SelectTrigger size="sm" aria-label="Sort customers" className="md:w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="recent">Recent chats</SelectItem>
            <SelectItem value="spent">Most spent</SelectItem>
            <SelectItem value="due">Due to order</SelectItem>
          </SelectContent>
        </Select>
        <span className="hidden flex-1 md:block" />
        <SearchInput
          label="Search customers"
          placeholder="Name, phone or email"
          value={text}
          onChange={setText}
          className="md:w-70"
        />
      </div>

      {error && <p className="px-7 py-5 text-destructive">Could not load customers.</p>}
      {data && data.items.length === 0 && (
        <div className="mx-4 flex flex-col items-center gap-2 rounded-[14px] border border-dashed px-6 py-14 text-center md:mx-7">
          <span className="flex size-11 items-center justify-center rounded-xl bg-muted">
            <Users className="size-5" />
          </span>
          <p className="font-medium text-foreground">
            {search.q || search.label || search.segment !== 'all' ? 'No customers match' : 'No customers yet'}
          </p>
          <p className="max-w-100 text-muted-foreground">
            {search.q || search.label || search.segment !== 'all'
              ? 'Try another search or group.'
              : 'Customers appear when they message you. You can also add them or import a CSV.'}
          </p>
        </div>
      )}

      {data && data.items.length > 0 && (
        <>
          <div className="hidden @min-[960px]/customers:block">
            <div className={cn(ROW_GRID, 'h-8.5 border-y px-7 text-xs text-muted-foreground')}>
              <span>Customer</span>
              <span>Stage</span>
              <span>Labels</span>
              <span className="text-end">Orders</span>
              <span className="text-end">Spent</span>
              <span className="text-end">Last message</span>
            </div>
            {data.items.map((c) => (
              <CustomerRow key={c.id} customer={c} currency={currency} onOpen={() => set({ customer: c.id })} />
            ))}
          </div>
          <ul className="flex flex-col divide-y border-y @min-[960px]/customers:hidden">
            {data.items.map((c) => (
              <CustomerCard key={c.id} customer={c} currency={currency} onOpen={() => set({ customer: c.id })} />
            ))}
          </ul>
          <div className="flex items-center justify-between px-4 py-3 text-muted-foreground md:px-7">
            <span className="tabular-nums">
              {from}–{to} of {total}
            </span>
            <div className="flex gap-1">
              <Button
                size="icon-sm"
                variant="outline"
                aria-label="Previous page"
                disabled={page <= 1}
                onClick={() => void navigate({ search: (p) => ({ ...p, page: page - 1 }) })}
              >
                <ChevronLeft className="rtl:rotate-180" />
              </Button>
              <Button
                size="icon-sm"
                variant="outline"
                aria-label="Next page"
                disabled={to >= total}
                onClick={() => void navigate({ search: (p) => ({ ...p, page: page + 1 }) })}
              >
                <ChevronRight className="rtl:rotate-180" />
              </Button>
            </div>
          </div>
          <div className="h-12 shrink-0" />
        </>
      )}

      <CustomerSheet
        customer={data?.items.find((c) => c.id === search.customer)}
        contactId={search.customer}
        onClose={() => set({ customer: undefined })}
      />
      <AddCustomerDialog open={dialog === 'add'} onOpenChange={(o) => setDialog(o ? 'add' : null)} />
      <ImportDialog open={dialog === 'import'} onOpenChange={(o) => setDialog(o ? 'import' : null)} />
      <GroupRulesDialog open={dialog === 'rules'} onOpenChange={(o) => setDialog(o ? 'rules' : null)} />
    </div>
  )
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

function CustomerRow({
  customer: c,
  currency,
  onOpen,
}: {
  customer: ContactListItem
  currency: string
  onOpen: () => void
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn(
        ROW_GRID,
        'min-h-15 w-full border-b px-7 py-2.5 text-start transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-none',
      )}
    >
      <Who customer={c} />
      <Stage customer={c} />
      <Labels labels={c.labels} max={3} />
      <span className="text-end tabular-nums">{c.orders || <span className="text-faint-foreground">0</span>}</span>
      <span className="text-end whitespace-nowrap tabular-nums">
        {c.spent ? formatMoney(c.spent, currency) : <span className="text-faint-foreground">—</span>}
      </span>
      <span className="text-end text-muted-foreground tabular-nums">
        {c.lastMessageAt ? shortTime(c.lastMessageAt) : '—'}
      </span>
    </button>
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
              {c.orders} {c.orders === 1 ? 'order' : 'orders'} · {formatMoney(c.spent, currency)}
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
