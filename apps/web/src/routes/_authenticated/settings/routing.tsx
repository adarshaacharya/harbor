import { createFileRoute, redirect } from '@tanstack/react-router'

// Assignment and hours are part of Team now.
export const Route = createFileRoute('/_authenticated/settings/routing')({
  beforeLoad: () => {
    throw redirect({ to: '/settings/team', replace: true })
  },
})
