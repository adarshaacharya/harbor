import { createFileRoute } from '@tanstack/react-router'
import { ConnectorPage } from '@/features/settings/connectors/connector-page'

export const Route = createFileRoute('/_authenticated/settings/connectors/$connectorId')({
  component: function ConnectorRoute() {
    const { connectorId } = Route.useParams()
    return <ConnectorPage connectorId={connectorId} />
  },
})
