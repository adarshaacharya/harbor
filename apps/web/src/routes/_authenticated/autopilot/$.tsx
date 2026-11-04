import { createFileRoute, redirect } from '@tanstack/react-router'

// Autopilot was renamed Routines: /autopilot/<anything> goes to the same page under /routines.
export const Route = createFileRoute('/_authenticated/autopilot/$')({
  beforeLoad: ({ params, location }) => {
    throw redirect({ href: `/routines/${params._splat ?? ''}${location.searchStr}` })
  },
})
