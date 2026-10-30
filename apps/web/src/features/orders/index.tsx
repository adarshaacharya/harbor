import { formatMoney, type OrderStatus, type OrderView } from '@omni/shared'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getRouteApi } from '@tanstack/react-router'
import { formatDistanceToNowStrict } from 'date-fns'
import { Check, ShoppingBag, Sparkles, Truck, X } from 'lucide-react'
import { type MouseEvent, useState } from 'react'
import { toast } from 'sonner'
import { SearchInput } from '@/components/data/search-input'
import { type Stat, StatStrip } from '@/components/data/stat-strip'
import { ViewTabs } from '@/components/data/view-tabs'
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
import { Checkbox } from '@/components/ui/checkbox'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { ContactAvatar } from '@/features/inbox/channel'
import { ProductThumb } from '@/features/products/product-thumb'
import { useAbility } from '@/hooks/use-ability'
import { useMediaQuery } from '@/hooks/use-media-query'
import { useIsMobile } from '@/hooks/use-mobile'
import { invalidateConversations, type OrderAction, ordersQuery, updateOrderStatus, workspaceQuery } from '@/lib/api'
import { cn } from '@/lib/utils'
import { OrderActionDialog } from './order-actions'
import { OrderDetail } from './order-detail'
import {
  dayLabel,
  defaultMessage,
  deliverTo,
  itemCount,
  itemsText,
  lineName,
  orderCustomer,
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

// Table columns grow with the list's width: payment and time at 1200px, the delivery area at 1640px.
const ROW_GRID =
  'grid gap-x-3 grid-cols-[16px_72px_minmax(150px,1fr)_minmax(180px,1.4fr)_128px_136px_156px] @min-[1200px]/orders:grid-cols-[16px_80px_minmax(170px,1fr)_minmax(220px,1.5fr)_120px_128px_140px_84px_156px] @min-[1640px]/orders:grid-cols-[16px_88px_minmax(200px,1fr)_minmax(320px,2.2fr)_minmax(170px,0.9fr)_140px_144px_150px_100px_170px]'
const PAY_COL = 'hidden @min-[1200px]/orders:flex'
const WIDE_COL = 'hidden @min-[1640px]/orders:flex'

/** The currency most orders use, for totals across orders. */
function mainCurrency(orders: OrderView[]) {
  const tally = new Map<string, number>()
  for (const o of orders) tally.set(o.currency, (tally.get(o.currency) ?? 0) + 1)
  return [...tally].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'USD'
}

const ago = (iso: string) => formatDistanceToNowStrict(new Date(iso), { addSuffix: true })

function orderStats(orders: OrderView[], openTab: (tab: OrdersTab) => void): Stat[] {
  const currency = mainCurrency(orders)
  const money = (n: number) => formatMoney(n, currency)
  const sum = (list: OrderView[]) => list.filter((o) => o.currency === currency).reduce((n, o) => n + o.total, 0)
  const now = Date.now()
  const pending = orders.filter((o) => o.status === 'pending')
  const toShip = orders.filter((o) => o.status === 'confirmed')
  const week = orders.filter((o) => now - new Date(o.createdAt).getTime() < 7 * DAY_MS && o.status !== 'cancelled')
  const sold = week.filter((o) => o.status === 'confirmed' || o.status === 'fulfilled')
  const byAi = week.filter((o) => o.createdBy === 'ai').length

  // Daily sales for the little bar chart, today last.
  const daily = Array.from({ length: 7 }, () => 0)
  for (const o of sold) {
    if (o.currency !== currency) continue
    const daysAgo = Math.floor((now - new Date(o.createdAt).getTime()) / DAY_MS)
    daily[6 - Math.min(6, daysAgo)] = (daily[6 - Math.min(6, daysAgo)] ?? 0) + o.total
  }
  const top = Math.max(...daily, 1)
  const oldest = pending.at(-1)

  return [
    {
      label: 'To confirm',
      value: pending.length,
      aside: pending.length ? money(sum(pending)) : undefined,
      hint: oldest ? `Oldest placed ${ago(oldest.createdAt)}` : 'All caught up',
      tone: pending.length ? 'attention' : 'default',
      onClick: () => openTab('pending'),
    },
    {
      label: 'To ship',
      value: toShip.length,
      aside: toShip.length ? money(sum(toShip)) : undefined,
      hint: toShip.length ? 'Confirmed, not handed to the courier' : 'Nothing to send',
      onClick: () => openTab('confirmed'),
    },
    {
      label: 'Sales, last 7 days',
      value: money(sum(sold)),
      hint: `${sold.length} confirmed ${sold.length === 1 ? 'order' : 'orders'}`,
      phoneHint: `${sold.length} confirmed`,
      chart: (
        <span className="flex h-10 items-end gap-0.75 pb-0.5" role="img" aria-label="Sales per day this week">
          {daily.map((v, i) => (
            <span
              // biome-ignore lint/suspicious/noArrayIndexKey: one bar per weekday, in a fixed order
              key={i}
              title={money(v)}
              className={cn('w-1.5 rounded-xs', i === 6 ? 'bg-foreground' : 'bg-input')}
              style={{ height: `${Math.max(3, Math.round((v / top) * 36))}px` }}
            />
          ))}
        </span>
      ),
    },
    {
      label: 'Orders, last 7 days',
      value: week.length,
      hint: (
        <span className="flex items-center gap-2">
          <span className="flex h-1 max-w-30 flex-1 overflow-hidden rounded-full bg-muted">
            <span className="bg-ai" style={{ width: `${week.length ? (byAi / week.length) * 100 : 0}%` }} />
          </span>
          <span className="inline-flex items-center gap-1 text-ai">
            <Sparkles className="size-3" />
            {byAi} of {week.length} placed by the AI
          </span>
        </span>
      ),
      phoneHint: (
        <span className="inline-flex items-center gap-1 text-ai">
          <Sparkles className="size-3" />
          {byAi} of {week.length} by the AI
        </span>
      ),
    },
  ]
}

export function Orders() {
  const { status, order: openNumber } = route.useSearch()
  const navigate = route.useNavigate()
  const queryClient = useQueryClient()
  const docked = useMediaQuery('(min-width: 1800px)')
  const phone = useIsMobile()
  const canUpdate = useAbility().can('update', 'Order')
  const { data: orders = [], isPending, error } = useQuery(ordersQuery())
  const { data: workspace } = useQuery(workspaceQuery)
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const [acting, setActing] = useState<{ order: OrderView; action: OrderAction } | null>(null)
  const [bulk, setBulk] = useState<'confirm' | 'cancel' | null>(null)

  const open = orders.find((o) => o.number === openNumber)
  const setOpen = (number?: number) => navigate({ search: (prev) => ({ ...prev, order: number }), replace: true })
  const openTab = (tab: OrdersTab) => {
    setSelected([])
    navigate({ search: (prev) => ({ ...prev, status: tab }) })
  }

  const count = (tab: OrdersTab) => (tab === 'all' ? orders.length : orders.filter((o) => o.status === tab).length)
  const query = search.trim().toLowerCase()
  const digits = query.replace(/\D/g, '')
  const visible = orders.filter(
    (o) =>
      (status === 'all' || o.status === status) &&
      (!query ||
        String(o.number).includes(query.replace('#', '')) ||
        orderCustomer(o).toLowerCase().includes(query) ||
        (digits.length > 2 && (o.phone ?? '').replace(/\D/g, '').includes(digits)) ||
        o.lines.some((l) => lineName(l).toLowerCase().includes(query))),
  )
  const groups: { label: string; orders: OrderView[] }[] = []
  for (const o of visible) {
    const label = dayLabel(o.createdAt)
    const group = groups.find((g) => g.label === label)
    if (group) group.orders.push(o)
    else groups.push({ label, orders: [o] })
  }

  const currency = mainCurrency(orders)
  const selectedOrders = orders.filter((o) => selected.includes(o.id))
  const selectedPending = selectedOrders.filter((o) => o.status === 'pending')
  const selectedOpen = selectedOrders.filter((o) => o.status === 'pending' || o.status === 'confirmed')
  const allSelected = visible.length > 0 && visible.every((o) => selected.includes(o.id))
  const toggle = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))

  async function runBulk(kind: 'confirm' | 'cancel') {
    const list = kind === 'confirm' ? selectedPending : selectedOpen
    const fee = workspace?.deliveryFee ?? 0
    const failed: string[] = []
    for (const order of list) {
      const notify = order.conversationId ? defaultMessage(kind, order, order.deliveryFee || fee) : undefined
      try {
        await updateOrderStatus(
          order.id,
          kind,
          kind === 'confirm' ? { notify, deliveryFee: order.deliveryFee || fee } : { notify },
        )
      } catch (err) {
        failed.push(`#${order.number}: ${err instanceof Error ? err.message : 'failed'}`)
      }
    }
    const done = list.length - failed.length
    if (done)
      toast.success(`${done} ${done === 1 ? 'order' : 'orders'} ${kind === 'confirm' ? 'confirmed' : 'cancelled'}`)
    if (failed.length) toast.error(failed.join('\n'))
    setSelected([])
    void queryClient.invalidateQueries({ queryKey: ['orders'] })
    void queryClient.invalidateQueries({ queryKey: ['products'] })
    invalidateConversations(queryClient)
  }

  const act = (order: OrderView, action: OrderAction) => (e?: MouseEvent) => {
    e?.stopPropagation()
    setActing({ order, action })
  }
  const brandNew = !isPending && orders.length === 0

  const detail = open && (
    <OrderDetail
      order={open}
      phone={phone}
      onClose={() => setOpen(undefined)}
      onAction={(a) => setActing({ order: open, action: a })}
    />
  )

  return (
    <div className="relative flex min-h-0 flex-1">
      <div className="@container/orders flex min-w-0 flex-1 flex-col overflow-y-auto text-[13px]">
        <PageHeader
          title="Orders"
          description="The AI places orders for you to confirm. Confirming takes the items off stock."
        />

        {isPending && <Skeleton className="mx-4 h-24 rounded-[10px] md:mx-7" />}
        {!isPending && orders.length > 0 && <StatStrip stats={orderStats(orders, openTab)} />}

        {!brandNew && (
          <div className="sticky top-0 z-10 flex shrink-0 flex-col gap-2.5 bg-background px-4 pt-3 pb-2.5 md:flex-row md:items-center md:gap-3 md:px-7 md:pt-4 md:pb-3">
            <ViewTabs
              label="Order status"
              value={status}
              onChange={openTab}
              tabs={tabs.map((t) => ({ ...t, count: count(t.value), highlight: t.value === 'pending' }))}
              className="-mx-4 px-4 md:mx-0 md:px-0.5"
            />
            <span className="hidden flex-1 md:block" />
            <SearchInput
              label="Search orders"
              placeholder="Order #, customer, phone or item"
              value={search}
              onChange={setSearch}
              className="md:w-70"
            />
          </div>
        )}

        {error && <p className="px-7 py-5 text-destructive">Could not load orders.</p>}

        {(brandNew || (!isPending && visible.length === 0)) && (
          <div className="mx-4 my-2 flex flex-col items-center gap-3.5 rounded-xl border border-dashed border-input px-5 py-12 text-center md:mx-7 md:mb-7 md:py-16">
            <span className="flex size-11 items-center justify-center rounded-[10px] bg-muted text-foreground">
              <ShoppingBag className="size-5.5" />
            </span>
            <span className="text-[15px] font-semibold text-foreground">
              {query ? 'No matching orders' : brandNew ? 'No orders yet' : 'Nothing here'}
            </span>
            <span className="-mt-1.5 max-w-105 text-pretty text-muted-foreground">
              {query
                ? `Nothing matches “${search}”.`
                : brandNew
                  ? 'When a customer buys in chat, the AI places the order here for you to approve. Confirming takes the items off stock and messages the customer.'
                  : emptyText[status]}
            </span>
          </div>
        )}

        {visible.length > 0 && (
          <>
            {/* Desktop: a table grouped by day. */}
            <div className="hidden @min-[900px]/orders:block">
              <div
                className={cn(
                  ROW_GRID,
                  'sticky top-15 z-[9] h-8.5 items-center border-y bg-background px-7 text-xs text-muted-foreground',
                )}
              >
                <span>
                  <Checkbox
                    aria-label="Select all orders shown"
                    checked={allSelected}
                    onCheckedChange={() => setSelected(allSelected ? [] : visible.map((o) => o.id))}
                  />
                </span>
                <span>Order</span>
                <span>Customer</span>
                <span>Items</span>
                <span className={WIDE_COL}>Deliver to</span>
                <span className={PAY_COL}>Payment</span>
                <span className="pe-6 text-end">Total</span>
                <span>Status</span>
                <span className={PAY_COL}>Placed</span>
                <span>
                  <span className="sr-only">Actions</span>
                </span>
              </div>
              {groups.map((g) => (
                <div key={g.label}>
                  <div className="flex h-8 items-center gap-2 border-b bg-sidebar px-7 text-xs">
                    <span className="font-semibold text-foreground">{g.label}</span>
                    <span className="text-muted-foreground">
                      {g.orders.length} {g.orders.length === 1 ? 'order' : 'orders'} ·{' '}
                      {formatMoney(
                        g.orders.filter((o) => o.currency === currency).reduce((n, o) => n + o.total, 0),
                        currency,
                      )}
                    </span>
                  </div>
                  {g.orders.map((o) => (
                    <OrderRow
                      key={o.id}
                      order={o}
                      open={o.number === openNumber}
                      selected={selected.includes(o.id)}
                      canUpdate={canUpdate}
                      onOpen={() => setOpen(o.number)}
                      onToggle={() => toggle(o.id)}
                      onAction={(a) => act(o, a)}
                    />
                  ))}
                </div>
              ))}
            </div>

            {/* Phones: one card per order. */}
            <ul className="flex flex-col gap-2.5 px-4 pb-4 md:px-7 @min-[900px]/orders:hidden">
              {visible.map((o) => (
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
        )}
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

      {selectedOrders.length > 0 && (
        <div className="absolute start-1/2 bottom-5 z-20 hidden -translate-x-1/2 items-center gap-1.5 rounded-[10px] bg-foreground py-1.5 ps-3.5 pe-1.5 text-[13px] whitespace-nowrap text-background shadow-xl md:flex">
          <span className="font-medium">{selectedOrders.length} selected</span>
          <span className="me-2 opacity-70 tabular-nums">
            {formatMoney(
              selectedOrders.filter((o) => o.currency === currency).reduce((n, o) => n + o.total, 0),
              currency,
            )}
          </span>
          {canUpdate && selectedOpen.length > 0 && (
            <button
              type="button"
              onClick={() => setBulk('cancel')}
              className="h-7 rounded-md px-2.5 font-medium opacity-85 hover:bg-background/10"
            >
              Cancel orders
            </button>
          )}
          {canUpdate && selectedPending.length > 0 && (
            <button
              type="button"
              onClick={() => setBulk('confirm')}
              className="inline-flex h-7 items-center gap-1.25 rounded-md bg-primary px-2.5 font-medium text-primary-foreground"
            >
              <Check className="size-3" />
              Confirm {selectedPending.length}
            </button>
          )}
          <button
            type="button"
            onClick={() => setSelected([])}
            aria-label="Clear selection"
            className="flex size-7 items-center justify-center rounded-md opacity-70 hover:bg-background/10"
          >
            <X className="size-3.5" />
          </button>
        </div>
      )}

      {acting && <OrderActionDialog order={acting.order} action={acting.action} onClose={() => setActing(null)} />}

      <AlertDialog open={bulk !== null} onOpenChange={(value) => !value && setBulk(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {bulk === 'confirm'
                ? `Confirm ${selectedPending.length} ${selectedPending.length === 1 ? 'order' : 'orders'}?`
                : `Cancel ${selectedOpen.length} ${selectedOpen.length === 1 ? 'order' : 'orders'}?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {bulk === 'confirm'
                ? `Takes ${selectedPending.reduce((n, o) => n + itemCount(o), 0)} items off stock${
                    workspace?.deliveryFee
                      ? `, adds your ${formatMoney(workspace.deliveryFee, currency)} delivery charge`
                      : ''
                  } and sends each customer the standard confirmation message.`
                : 'Each customer gets a short cancellation message. Items from confirmed orders go back into stock.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Back</AlertDialogCancel>
            <AlertDialogAction
              className={bulk === 'cancel' ? buttonVariants({ variant: 'destructive' }) : undefined}
              onClick={() => bulk && void runBulk(bulk)}
            >
              {bulk === 'confirm' ? 'Confirm orders' : 'Cancel orders'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

function PlacedBy({ order }: { order: OrderView }) {
  if (order.createdBy === 'ai')
    return (
      <span className="inline-flex items-center gap-0.75 text-xs text-ai">
        <Sparkles className="size-2.75" />
        AI
      </span>
    )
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

function OrderRow({
  order,
  open,
  selected,
  canUpdate,
  onOpen,
  onToggle,
  onAction,
}: {
  order: OrderView
  open: boolean
  selected: boolean
  canUpdate: boolean
  onOpen: () => void
  onToggle: () => void
  onAction: (action: OrderAction) => (e?: MouseEvent) => void
}) {
  const name = orderCustomer(order)
  const pay = paymentInfo(order)
  const place = deliverTo(order)
  const cancelled = order.status === 'cancelled'

  return (
    // The row opens the order; the checkbox, order number and buttons inside are real controls.
    // biome-ignore lint/a11y/useKeyWithClickEvents: keyboard users open the order with the #number button
    // biome-ignore lint/a11y/noStaticElementInteractions: a click anywhere on the row is a shortcut, not the only way in
    <div
      onClick={onOpen}
      className={cn(
        ROW_GRID,
        'min-h-14 cursor-pointer items-center border-b px-7 transition-colors hover:bg-accent',
        open ? 'bg-accent' : selected && 'bg-primary/10',
        cancelled && 'text-muted-foreground',
      )}
    >
      <span className="flex">
        <Checkbox
          aria-label={`Select order #${order.number}`}
          checked={selected}
          onCheckedChange={onToggle}
          onClick={(e) => e.stopPropagation()}
        />
      </span>
      <span className="flex min-w-0 flex-col">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            onOpen()
          }}
          className="self-start font-semibold text-foreground tabular-nums outline-none hover:underline focus-visible:underline"
        >
          #{order.number}
        </button>
        <PlacedBy order={order} />
      </span>
      <span className="flex min-w-0 items-center gap-2.5">
        <ContactAvatar
          name={name}
          channel={order.channel ?? undefined}
          size="sm"
          className="[&>span:first-child]:size-7"
        />
        <span className="flex min-w-0 flex-col">
          <span className="truncate font-medium text-foreground">{name}</span>
          <span className="truncate text-xs text-muted-foreground">{order.phone ?? order.contact.phone}</span>
        </span>
      </span>
      <span className="min-w-0">
        <ItemsCell order={order} thumb="size-7" />
      </span>
      <span className={cn(WIDE_COL, 'min-w-0 flex-col')}>
        <span className="truncate">{place.area}</span>
        <span className="truncate text-xs text-muted-foreground">{place.city}</span>
      </span>
      <span className={cn(PAY_COL, 'min-w-0 flex-col')}>
        <span className="truncate">{pay.label}</span>
        <span className={cn('truncate text-xs', pay.paid ? 'text-success-foreground' : 'text-muted-foreground')}>
          {pay.note}
        </span>
      </span>
      <span
        className={cn(
          'pe-6 text-end whitespace-nowrap tabular-nums',
          cancelled ? 'line-through' : 'font-semibold text-foreground',
        )}
      >
        {formatMoney(order.total, order.currency)}
      </span>
      <span>
        <StatusPill status={order.status} />
      </span>
      <span className={cn(PAY_COL, 'whitespace-nowrap text-muted-foreground')}>{ago(order.createdAt)}</span>
      <span className="flex justify-end gap-1">
        {canUpdate && order.status === 'pending' && (
          <>
            <Button size="xs" variant="outline" className="h-7 px-2.25" onClick={onAction('cancel')}>
              Cancel order
            </Button>
            <Button size="xs" className="h-7 px-2.5" onClick={onAction('confirm')}>
              <Check data-icon="inline-start" />
              Confirm
            </Button>
          </>
        )}
        {canUpdate && order.status === 'confirmed' && (
          <Button size="xs" variant="outline" className="h-7 px-2.25" onClick={onAction('fulfill')}>
            <Truck data-icon="inline-start" />
            Mark shipped
          </Button>
        )}
      </span>
    </div>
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
          <StatusPill status={order.status} className="ms-auto" />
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
            <span className="text-xs text-muted-foreground">{order.phone ?? order.contact.phone}</span>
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
            <span className="text-xs text-muted-foreground">{pay.label}</span>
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
