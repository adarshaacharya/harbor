import { createFileRoute, redirect } from '@tanstack/react-router'

/** Chat links and sale pages are one Links page now. */
export const Route = createFileRoute('/_authenticated/settings/chat-links')({
  beforeLoad: () => {
    throw redirect({ to: '/settings/links' })
  },
})
