import { createFileRoute } from '@tanstack/react-router'
import { Products, preloadProducts } from '@/features/products'
import { hasTableParams } from '@/lib/prefetch'

export const Route = createFileRoute('/_authenticated/products/')({
  loaderDeps: ({ search }) => ({ tableInUrl: hasTableParams(search, []) }),
  loader: ({ context, deps }) => preloadProducts(context.queryClient, deps.tableInUrl),
  component: Products,
})
