import { createFileRoute } from '@tanstack/react-router'
import { WebhookPage } from '@/features/settings/connectors/webhooks'

export const Route = createFileRoute('/_authenticated/settings/connectors/webhooks/$webhookId')({
  component: function WebhookRoute() {
    const { webhookId } = Route.useParams()
    return <WebhookPage webhookId={webhookId} />
  },
})
