import { createFileRoute, redirect } from '@tanstack/react-router'

// Comment replies live in Posts›Comments now.
export const Route = createFileRoute('/_authenticated/settings/comments')({
  beforeLoad: () => {
    throw redirect({ to: '/posts', search: { tab: 'comments' }, replace: true })
  },
})
