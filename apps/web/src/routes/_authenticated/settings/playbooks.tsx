import { createFileRoute, redirect } from '@tanstack/react-router'

// Skills are a library on the Agents page now.
export const Route = createFileRoute('/_authenticated/settings/playbooks')({
  beforeLoad: () => {
    throw redirect({ to: '/agents', search: { tab: 'skills' } })
  },
})
