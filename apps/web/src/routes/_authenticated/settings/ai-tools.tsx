import { createFileRoute } from '@tanstack/react-router'
import { SettingsAiTools } from '@/features/settings/ai-tools'

export const Route = createFileRoute('/_authenticated/settings/ai-tools')({
  component: SettingsAiTools,
})
