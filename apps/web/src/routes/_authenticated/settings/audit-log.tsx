import { createFileRoute } from '@tanstack/react-router'
import { SettingsAuditLog } from '@/features/settings/audit-log'

export const Route = createFileRoute('/_authenticated/settings/audit-log')({
  component: SettingsAuditLog,
})
