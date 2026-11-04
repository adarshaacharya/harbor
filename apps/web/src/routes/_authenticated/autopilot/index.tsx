import { createFileRoute, redirect } from '@tanstack/react-router'

// Autopilot was renamed Routines; old links and bookmarks still land there.
export const Route = createFileRoute('/_authenticated/autopilot/')({
  beforeLoad: ({ location }) => {
    throw redirect({ href: `/routines${location.searchStr}` })
  },
})
