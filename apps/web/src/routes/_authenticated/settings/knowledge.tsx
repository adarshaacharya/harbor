import { createFileRoute } from '@tanstack/react-router'
import { SettingsKnowledge } from '@/features/settings/knowledge'

export const Route = createFileRoute('/_authenticated/settings/knowledge')({
  component: SettingsKnowledge,
})
