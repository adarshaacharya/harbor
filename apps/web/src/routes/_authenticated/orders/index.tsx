import { pageFilters } from '@harbor/shared/pages'
import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { Orders, preloadOrders } from '@/features/orders'
import { hasTableParams } from '@/lib/prefetch'

export const Route = createFileRoute('/_authenticated/orders/')({
  // Pending first: approving AI orders is the main job of this page.
  // Loose: the table keeps its own page, sort and filters in the URL too.
  validateSearch: z.looseObject({
    status: pageFilters.orders.shape.status.catch('pending'),
    // The open order, by number, so a link can open it directly.
    order: pageFilters.orders.shape.order.optional().catch(undefined),
  }),
  loaderDeps: ({ search }) => ({ status: search.status, tableInUrl: hasTableParams(search, ['status', 'order']) }),
  loader: ({ context, deps }) => preloadOrders(context.queryClient, deps, deps.tableInUrl),
  component: Orders,
})
