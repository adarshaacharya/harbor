import { createFileRoute } from '@tanstack/react-router'
import { SettingsOtherApps } from '@/features/settings/other-apps'

export const Route = createFileRoute('/_authenticated/settings/other-apps')({
  component: SettingsOtherApps,
})
