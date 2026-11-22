import { createFileRoute } from '@tanstack/react-router'
import { SettingsChatLinks } from '@/features/settings/chat-links'

export const Route = createFileRoute('/_authenticated/settings/chat-links')({
  component: SettingsChatLinks,
})
