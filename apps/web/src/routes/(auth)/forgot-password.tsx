import { createFileRoute, redirect } from '@tanstack/react-router'
import { ForgotPassword } from '@/features/auth/password'
import { fetchAuthConfig } from '@/lib/auth-client'

export const Route = createFileRoute('/(auth)/forgot-password')({
  // Without email on this install there is nothing to send; an admin resets passwords instead.
  beforeLoad: async () => {
    if (!(await fetchAuthConfig()).email) throw redirect({ to: '/sign-in' })
  },
  component: ForgotPassword,
})
