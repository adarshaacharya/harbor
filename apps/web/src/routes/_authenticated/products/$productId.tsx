import { createFileRoute } from '@tanstack/react-router'
import { ProductPage } from '@/features/products/product-page'

export const Route = createFileRoute('/_authenticated/products/$productId')({
  component: function ProductRoute() {
    const { productId } = Route.useParams()
    return <ProductPage productId={productId} />
  },
})
