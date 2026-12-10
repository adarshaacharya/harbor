import { createFileRoute } from '@tanstack/react-router'
import { SettingsTeamPage } from '@/features/settings/merged'

export const Route = createFileRoute('/_authenticated/settings/team')({
  component: SettingsTeamPage,
})
