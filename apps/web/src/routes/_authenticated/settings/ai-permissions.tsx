import { createFileRoute, redirect } from '@tanstack/react-router'

// Lives on the sales agent's page now.
export const Route = createFileRoute('/_authenticated/settings/ai-permissions')({
  beforeLoad: () => {
    throw redirect({ to: '/agents/$agentId', params: { agentId: 'sales' }, search: { tab: 'limits' } })
  },
})
