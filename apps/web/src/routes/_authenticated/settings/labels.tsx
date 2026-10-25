import { createFileRoute } from '@tanstack/react-router'
import { SettingsLabels } from '@/features/settings/labels'

export const Route = createFileRoute('/_authenticated/settings/labels')({
  component: SettingsLabels,
})
