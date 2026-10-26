import { createFileRoute } from '@tanstack/react-router'
import { SettingsPlaybooks } from '@/features/settings/playbooks'

export const Route = createFileRoute('/_authenticated/settings/playbooks')({
  component: SettingsPlaybooks,
})
