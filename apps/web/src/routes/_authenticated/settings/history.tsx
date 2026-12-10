import { createFileRoute } from '@tanstack/react-router'
import { SettingsHistory } from '@/features/settings/changes'

export const Route = createFileRoute('/_authenticated/settings/history')({
  component: SettingsHistory,
})
