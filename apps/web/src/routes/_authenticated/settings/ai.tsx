import { createFileRoute, redirect } from '@tanstack/react-router'

// The AI's personality, rules and shop basics live on the Train page; its on/off switch is on Channels.
export const Route = createFileRoute('/_authenticated/settings/ai')({
  beforeLoad: () => {
    throw redirect({ to: '/train', search: { tab: 'personality' } })
  },
})
