import { createFileRoute } from '@tanstack/react-router'
import { SettingsOtherApps } from '@/features/settings/merged'

export const Route = createFileRoute('/_authenticated/settings/other-apps')({
  component: SettingsOtherApps,
})
