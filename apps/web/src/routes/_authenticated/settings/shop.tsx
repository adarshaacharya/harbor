import { createFileRoute } from '@tanstack/react-router'
import { SettingsShop } from '@/features/settings/shop'

export const Route = createFileRoute('/_authenticated/settings/shop')({
  component: SettingsShop,
})
