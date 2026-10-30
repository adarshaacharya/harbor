import { createFileRoute } from '@tanstack/react-router'
import { SettingsConnectors } from '@/features/settings/connectors'

export const Route = createFileRoute('/_authenticated/settings/connectors/')({
  component: SettingsConnectors,
})
