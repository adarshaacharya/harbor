import { createFileRoute } from '@tanstack/react-router'
import { SettingsAiPermissions } from '@/features/settings/ai-permissions'

export const Route = createFileRoute('/_authenticated/settings/ai-permissions')({
  component: SettingsAiPermissions,
})
