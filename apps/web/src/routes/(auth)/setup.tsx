import { createFileRoute, redirect } from '@tanstack/react-router'
import { Setup } from '@/features/auth/setup'
import { fetchNeedsSetup } from '@/lib/auth-client'

export const Route = createFileRoute('/(auth)/setup')({
  beforeLoad: async () => {
    if (!(await fetchNeedsSetup())) throw redirect({ to: '/sign-in' })
  },
  component: Setup,
})
