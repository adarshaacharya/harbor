import { createFileRoute } from '@tanstack/react-router'
import { ShopifyPage } from '@/features/settings/connectors/shopify-page'

export const Route = createFileRoute('/_authenticated/settings/connectors/shopify')({
  component: ShopifyPage,
})
