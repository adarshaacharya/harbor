import { createFileRoute, redirect } from '@tanstack/react-router'

// "Agents" now means the shop's own AI; AI apps moved to Other apps.
export const Route = createFileRoute('/_authenticated/settings/agents')({
  beforeLoad: () => {
    throw redirect({ to: '/settings/other-apps', replace: true })
  },
})
