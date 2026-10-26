import { createFileRoute } from '@tanstack/react-router'
import { SettingsPayments } from '@/features/settings/payments'

export const Route = createFileRoute('/_authenticated/settings/payments')({
  component: SettingsPayments,
})
