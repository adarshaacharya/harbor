import { createFileRoute, redirect } from '@tanstack/react-router'

// Knowledge is shared by all agents: it lives on the Agents page.
export const Route = createFileRoute('/_authenticated/settings/knowledge')({
  beforeLoad: () => {
    throw redirect({ to: '/agents', search: { tab: 'knowledge' } })
  },
})
