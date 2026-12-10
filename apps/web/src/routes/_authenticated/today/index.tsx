import { createFileRoute, redirect } from '@tanstack/react-router'

// Today and AI's day became Home.
export const Route = createFileRoute('/_authenticated/today/')({
  beforeLoad: () => {
    throw redirect({ to: '/home', replace: true })
  },
})
