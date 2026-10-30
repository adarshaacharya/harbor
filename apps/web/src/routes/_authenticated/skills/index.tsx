import { createFileRoute, redirect } from '@tanstack/react-router'

// Old address of the Train page.
export const Route = createFileRoute('/_authenticated/skills/')({
  beforeLoad: () => {
    throw redirect({ to: '/train' })
  },
})
