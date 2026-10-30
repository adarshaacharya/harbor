import { createFileRoute } from '@tanstack/react-router'
import { WooCommercePage } from '@/features/settings/connectors/woocommerce-page'

export const Route = createFileRoute('/_authenticated/settings/connectors/woocommerce')({
  component: WooCommercePage,
})
