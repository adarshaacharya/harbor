import { createFileRoute, redirect } from '@tanstack/react-router'

// New agent is a dialog on the Agents page; old links open it there.
export const Route = createFileRoute('/_authenticated/agents/new')({
  beforeLoad: () => {
    throw redirect({ to: '/agents', search: { new: 'agent' }, replace: true })
  },
})
