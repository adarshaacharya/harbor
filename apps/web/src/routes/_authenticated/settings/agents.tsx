import { createFileRoute } from '@tanstack/react-router'
import { SettingsAgents } from '@/features/settings/agents'

export const Route = createFileRoute('/_authenticated/settings/agents')({
  component: SettingsAgents,
})
