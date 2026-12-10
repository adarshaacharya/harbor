import { createFileRoute, redirect } from '@tanstack/react-router'

// Changes and the audit log are one History page now.
export const Route = createFileRoute('/_authenticated/settings/audit-log')({
  beforeLoad: () => {
    throw redirect({ to: '/settings/history', replace: true })
  },
})
