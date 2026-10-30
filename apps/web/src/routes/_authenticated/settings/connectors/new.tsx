import { createFileRoute } from '@tanstack/react-router'
import { NewConnector } from '@/features/settings/connectors/connection-form'

export const Route = createFileRoute('/_authenticated/settings/connectors/new')({
  component: NewConnector,
})
