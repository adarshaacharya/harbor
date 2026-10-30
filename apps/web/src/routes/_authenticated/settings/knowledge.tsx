import { createFileRoute, redirect } from '@tanstack/react-router'

// Knowledge lives on the Train page now.
export const Route = createFileRoute('/_authenticated/settings/knowledge')({
  beforeLoad: () => {
    throw redirect({ to: '/train', search: { tab: 'knowledge' } })
  },
})
