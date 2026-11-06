import { createFileRoute } from '@tanstack/react-router'
import { NewWebhook } from '@/features/settings/connectors/webhooks'

export const Route = createFileRoute('/_authenticated/settings/connectors/webhooks/new')({
  component: NewWebhook,
})
