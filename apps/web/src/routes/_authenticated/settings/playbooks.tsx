import { createFileRoute, redirect } from '@tanstack/react-router'

// Skills live on the Train page now.
export const Route = createFileRoute('/_authenticated/settings/playbooks')({
  beforeLoad: () => {
    throw redirect({ to: '/train', search: { tab: 'skills' } })
  },
})
