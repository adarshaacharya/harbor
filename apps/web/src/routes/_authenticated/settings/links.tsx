import { createFileRoute } from '@tanstack/react-router'
import { SettingsLinks } from '@/features/settings/links'

export const Route = createFileRoute('/_authenticated/settings/links')({
  component: SettingsLinks,
})
