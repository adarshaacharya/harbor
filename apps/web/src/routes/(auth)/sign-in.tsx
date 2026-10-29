import { createFileRoute, redirect } from '@tanstack/react-router'
import { z } from 'zod'
import { afterSignIn, SignIn } from '@/features/auth/sign-in'
import { authClient, fetchAuthConfig } from '@/lib/auth-client'

export const Route = createFileRoute('/(auth)/sign-in')({
  // `.loose()` keeps the signed OAuth query when an AI app (Claude, ChatGPT) sent the teammate here to sign in.
  validateSearch: z.object({ redirect: z.string().optional() }).loose(),
  beforeLoad: async ({ search }) => {
    const config = await fetchAuthConfig()
    if (config.needsSetup) throw redirect({ to: '/onboarding' })
    const { data } = await authClient.getSession()
    // Already signed in (a reload, or signed in in another tab): go where they were headed.
    if (data) throw redirect({ href: afterSignIn(search.redirect), replace: true })
    return { canEmail: config.email }
  },
  component: SignIn,
})
