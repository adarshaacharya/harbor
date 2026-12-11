import { pageFilters } from '@harbor/shared/pages'
import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { Customers, preloadCustomers } from '@/features/customers'
import { hasTableParams } from '@/lib/prefetch'

export const Route = createFileRoute('/_authenticated/customers/')({
  // Loose: the table keeps its own page, sort and filters in the URL too.
  validateSearch: z.looseObject({
    segment: pageFilters.customers.shape.segment.catch('all'),
    /** The customer open in the side panel. */
    customer: z.uuid().optional().catch(undefined),
  }),
  loaderDeps: ({ search }) => ({
    segment: search.segment,
    tableInUrl: hasTableParams(search, ['segment', 'customer']),
  }),
  loader: ({ context, deps }) => preloadCustomers(context.queryClient, deps.segment, deps.tableInUrl),
  component: Customers,
})
