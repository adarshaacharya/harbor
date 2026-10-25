import { formatMoney, type OrderStatus, type OrderView } from '@omni/shared'
import { useQuery } from '@tanstack/react-query'
import { getRouteApi } from '@tanstack/react-router'
import { formatDistanceToNowStrict } from 'date-fns'
import { ShoppingBag } from 'lucide-react'
import { useState } from 'react'
import { Main } from '@/components/layout/main'
import { PageHeader } from '@/components/layout/page-header'
import { Badge } from '@/components/ui/badge'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { orderCountsQuery, ordersQuery } from '@/lib/api'
import { cn } from '@/lib/utils'
import { OrderActions } from './order-actions'
import { OrderCard } from './order-card'
import { lineName, orderCustomer, statusMeta } from './order-utils'

export type OrdersTab = OrderStatus | 'all'

const tabs: { value: OrdersTab; label: string }[] = [
  { value: 'pending', label: 'Awaiting approval' },
  { value: 'confirmed', label: 'Confirmed' },
  { value: 'fulfilled', label: 'Fulfilled' },
  { value: 'cancelled', label: 'Cancelled' },
  { value: 'all', label: 'All' },
]

const emptyText: Record<OrdersTab, string> = {
  pending: 'Nothing waiting for approval. Orders the AI places show up here first.',
  confirmed: 'No confirmed orders waiting to be sent.',
  fulfilled: 'No fulfilled orders yet.',
  cancelled: 'No cancelled orders.',
  all: 'No orders yet. When a customer buys in chat, the AI places the order here for you to approve.',
}

const route = getRouteApi('/_authenticated/orders/')

export function Orders() {
  const { status } = route.useSearch()
  const navigate = route.useNavigate()
  const { data: orders = [], isPending, error } = useQuery(ordersQuery(status === 'all' ? undefined : status))
  const { data: counts = {} } = useQuery(orderCountsQuery)
  const [openId, setOpenId] = useState<string | null>(null)
  const open = orders.find((o) => o.id === openId)

  return (
    <>
      <PageHeader title="Orders" />
      <div className="flex shrink-0 items-center gap-3 overflow-x-auto border-b px-3 py-2 md:px-4">
        <Tabs value={status} onValueChange={(value) => navigate({ search: { status: value as OrdersTab } })}>
          <TabsList className="h-8">
            {tabs.map((tab) => (
              <TabsTrigger key={tab.value} value={tab.value} className="text-[13px]">
                {tab.label}
                {tab.value !== 'all' && (counts[tab.value] ?? 0) > 0 && (
                  <span
                    className={cn(
                      'rounded-full px-1.5 text-[11px] tabular-nums',
                      tab.value === 'pending' ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground',
                    )}
                  >
                    {counts[tab.value]}
                  </span>
                )}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <p className="ms-auto hidden shrink-0 text-xs text-muted-foreground lg:block">
          The AI places orders as pending. Confirming takes items off stock.
        </p>
      </div>

      <Main className="max-w-6xl md:py-4">
        <div>
          {isPending && <Skeleton className="h-48 w-full" />}
          {error && <p className="text-sm text-destructive">Could not load orders.</p>}
          {!isPending && !error && orders.length === 0 && (
            <Empty className="border">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <ShoppingBag />
                </EmptyMedia>
                <EmptyTitle>No orders here</EmptyTitle>
                <EmptyDescription>{emptyText[status]}</EmptyDescription>
              </EmptyHeader>
            </Empty>
          )}
          {orders.length > 0 && <OrdersTable orders={orders} onOpen={setOpenId} />}
        </div>

        <Sheet open={Boolean(open)} onOpenChange={(value) => !value && setOpenId(null)}>
          <SheetContent className="w-full overflow-y-auto sm:max-w-md">
            <SheetHeader>
              <SheetTitle>Order {open && `#${open.number}`}</SheetTitle>
              <SheetDescription>Items, delivery details and what happens next.</SheetDescription>
            </SheetHeader>
            {open && (
              <div className="px-4 pb-4">
                <OrderCard order={open} showConversationLink />
              </div>
            )}
          </SheetContent>
        </Sheet>
      </Main>
    </>
  )
}

function OrdersTable({ orders, onOpen }: { orders: OrderView[]; onOpen: (id: string) => void }) {
  return (
    <div className="overflow-x-auto rounded-lg border">
      <table className="w-full min-w-[44rem] text-[13px]">
        <thead>
          <tr className="border-b bg-muted/50 text-xs text-muted-foreground">
            <th className="w-20 px-3 py-2 text-start font-medium">Order</th>
            <th className="px-3 py-2 text-start font-medium">Customer</th>
            <th className="px-3 py-2 text-start font-medium">Items</th>
            <th className="px-3 py-2 text-end font-medium">Total</th>
            <th className="px-3 py-2 text-start font-medium">Status</th>
            <th className="px-3 py-2 text-start font-medium">Placed</th>
            <th className="w-0 px-3 py-2">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {orders.map((order) => (
            <tr
              key={order.id}
              className="cursor-pointer border-b last:border-b-0 hover:bg-accent/40"
              onClick={() => onOpen(order.id)}
            >
              <td className="px-3 py-2.5">
                <button
                  type="button"
                  className="font-semibold tabular-nums underline-offset-4 hover:underline"
                  onClick={(e) => {
                    e.stopPropagation()
                    onOpen(order.id)
                  }}
                >
                  #{order.number}
                </button>
              </td>
              <td className="px-3 py-2.5">
                <div className="flex flex-col">
                  <span className="font-medium">{orderCustomer(order)}</span>
                  {order.phone && <span className="text-xs text-muted-foreground">{order.phone}</span>}
                </div>
              </td>
              <td className="max-w-72 truncate px-3 py-2.5 text-muted-foreground">
                {order.lines.map((l) => `${l.quantity} × ${lineName(l)}`).join(', ')}
              </td>
              <td
                className={cn(
                  'px-3 py-2.5 text-end whitespace-nowrap tabular-nums',
                  order.status === 'cancelled' ? 'text-muted-foreground line-through' : 'font-medium',
                )}
              >
                {formatMoney(order.total, order.currency)}
              </td>
              <td className="px-3 py-2.5">
                <Badge variant={statusMeta[order.status].variant}>{statusMeta[order.status].label}</Badge>
              </td>
              <td className="px-3 py-2.5 whitespace-nowrap text-muted-foreground">
                {formatDistanceToNowStrict(new Date(order.createdAt), { addSuffix: true })}
              </td>
              {/* Actions open their own dialog; keep clicks from also opening the order sheet. */}
              <td className="px-3 py-2" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                <OrderActions order={order} size="xs" />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
