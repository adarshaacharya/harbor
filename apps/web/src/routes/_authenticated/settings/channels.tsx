import { createFileRoute } from '@tanstack/react-router'
import { SettingsChannels } from '@/features/settings/channels'

export const Route = createFileRoute('/_authenticated/settings/channels')({
  component: SettingsChannels,
})
