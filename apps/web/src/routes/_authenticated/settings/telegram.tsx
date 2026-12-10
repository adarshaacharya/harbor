import { createFileRoute, redirect } from '@tanstack/react-router'

// Message apps and AI apps share one Other apps page now.
export const Route = createFileRoute('/_authenticated/settings/telegram')({
  beforeLoad: () => {
    throw redirect({ to: '/settings/other-apps', replace: true })
  },
})
