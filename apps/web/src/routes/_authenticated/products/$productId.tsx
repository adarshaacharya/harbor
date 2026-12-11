import { createFileRoute } from '@tanstack/react-router'
import { ProductPage, preloadProduct } from '@/features/products/product-page'

export const Route = createFileRoute('/_authenticated/products/$productId')({
  loader: ({ context, params }) => preloadProduct(context.queryClient, params.productId),
  component: function ProductRoute() {
    const { productId } = Route.useParams()
    return <ProductPage productId={productId} />
  },
})
