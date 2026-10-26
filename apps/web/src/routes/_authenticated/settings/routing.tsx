import { createFileRoute } from '@tanstack/react-router'
import { SettingsRouting } from '@/features/settings/routing'

export const Route = createFileRoute('/_authenticated/settings/routing')({
  component: SettingsRouting,
})
