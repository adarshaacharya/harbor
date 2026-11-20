import { createFileRoute } from '@tanstack/react-router'
import { SettingsCustomerFields } from '@/features/settings/customer-fields'

export const Route = createFileRoute('/_authenticated/settings/customer-fields')({
  component: SettingsCustomerFields,
})
