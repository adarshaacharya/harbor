import { formatMoney, type OrderStatus, type OrderView } from '@omni/shared'
import { useQuery } from '@tanstack/react-query'
import { getRouteApi } from '@tanstack/react-router'
import { formatDistanceToNowStrict } from 'date-fns'
import { ShoppingBag } from 'lucide-react'
import { useState } from 'react'
import { ConfigDrawer } from '@/components/config-drawer'
import { Header } from '@/components/layout/header'
import { Main } from '@/components/layout/main'
import { ProfileDropdown } from '@/components/profile-dropdown'
import { Search } from '@/components/search'
import { ThemeSwitch } from '@/components/theme-switch'
import { Badge } from '@/components/ui/badge'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { orderCountsQuery, ordersQuery } from '@/lib/api'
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
      <Header>
        <Search className="me-auto" />
        <ThemeSwitch />
        <ConfigDrawer />
        <ProfileDropdown />
      </Header>

      <Main>
        <div className="mb-6">
          <h1 className="text-2xl font-bold">Orders</h1>
          <p className="text-muted-foreground">
            The AI places orders as pending. Confirming one takes its items off stock.
          </p>
        </div>

        <Tabs value={status} onValueChange={(value) => navigate({ search: { status: value as OrdersTab } })}>
          <div className="-mx-4 overflow-x-auto px-4 pb-1">
            <TabsList>
              {tabs.map((tab) => (
                <TabsTrigger key={tab.value} value={tab.value}>
                  {tab.label}
                  {tab.value !== 'all' && (counts[tab.value] ?? 0) > 0 && (
                    <Badge variant={tab.value === 'pending' ? 'default' : 'secondary'} className="px-1.5 tabular-nums">
                      {counts[tab.value]}
                    </Badge>
                  )}
                </TabsTrigger>
              ))}
            </TabsList>
          </div>
        </Tabs>

        <div className="mt-4">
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
    <div className="rounded-md border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-20">Order</TableHead>
            <TableHead>Customer</TableHead>
            <TableHead>Items</TableHead>
            <TableHead className="text-end">Total</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>Placed</TableHead>
            <TableHead className="w-0">
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {orders.map((order) => (
            <TableRow key={order.id} className="cursor-pointer" onClick={() => onOpen(order.id)}>
              <TableCell>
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
              </TableCell>
              <TableCell>
                <div className="flex flex-col">
                  <span>{orderCustomer(order)}</span>
                  {order.phone && <span className="text-xs text-muted-foreground">{order.phone}</span>}
                </div>
              </TableCell>
              <TableCell className="max-w-64 truncate text-muted-foreground">
                {order.lines.map((l) => `${l.quantity} × ${lineName(l)}`).join(', ')}
              </TableCell>
              <TableCell className="text-end font-medium tabular-nums">
                {formatMoney(order.total, order.currency)}
              </TableCell>
              <TableCell>
                <Badge variant={statusMeta[order.status].variant}>{statusMeta[order.status].label}</Badge>
              </TableCell>
              <TableCell className="text-muted-foreground">
                {formatDistanceToNowStrict(new Date(order.createdAt), { addSuffix: true })}
              </TableCell>
              {/* Actions open their own dialog; keep clicks from also opening the order sheet. */}
              <TableCell onClick={(e) => e.stopPropagation()}>
                <OrderActions order={order} size="xs" />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}
