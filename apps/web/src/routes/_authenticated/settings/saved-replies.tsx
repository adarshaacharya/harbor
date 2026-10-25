import { createFileRoute } from '@tanstack/react-router'
import { SettingsCanned } from '@/features/settings/canned'

export const Route = createFileRoute('/_authenticated/settings/saved-replies')({
  component: SettingsCanned,
})
