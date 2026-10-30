import { createFileRoute } from '@tanstack/react-router'
import { ProductPage } from '@/features/products/product-page'

export const Route = createFileRoute('/_authenticated/products/new')({
  component: () => <ProductPage />,
})
