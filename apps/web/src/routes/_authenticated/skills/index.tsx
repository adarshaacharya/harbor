import { createFileRoute, redirect } from '@tanstack/react-router'

// Old address of the skills page, now the Agents library.
export const Route = createFileRoute('/_authenticated/skills/')({
  beforeLoad: () => {
    throw redirect({ to: '/agents' })
  },
})
