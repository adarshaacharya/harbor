import { createFileRoute } from '@tanstack/react-router'
import { SettingsDiscounts } from '@/features/settings/discounts'

export const Route = createFileRoute('/_authenticated/settings/discounts')({
  component: SettingsDiscounts,
})
