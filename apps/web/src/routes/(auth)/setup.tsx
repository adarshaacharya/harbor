import { createFileRoute, redirect } from '@tanstack/react-router'

// The first account is now created in setup's first step; old links land there.
export const Route = createFileRoute('/(auth)/setup')({
  beforeLoad: () => {
    throw redirect({ to: '/onboarding' })
  },
})
