import { createFileRoute, redirect } from '@tanstack/react-router'

// WhatsApp templates live in Broadcasts›Templates now.
export const Route = createFileRoute('/_authenticated/settings/templates')({
  beforeLoad: () => {
    throw redirect({ to: '/broadcasts', search: { tab: 'templates' }, replace: true })
  },
})
