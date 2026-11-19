import { createFileRoute } from '@tanstack/react-router'
import { SettingsChanges } from '@/features/settings/changes'

export const Route = createFileRoute('/_authenticated/settings/changes')({
  component: SettingsChanges,
})
