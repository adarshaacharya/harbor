import { createFileRoute, redirect } from '@tanstack/react-router'

// Your own APIs now live on the Connectors page; old links land there.
export const Route = createFileRoute('/_authenticated/settings/ai-tools')({
  beforeLoad: () => {
    throw redirect({ to: '/settings/connectors' })
  },
})
