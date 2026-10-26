import { createFileRoute, redirect } from '@tanstack/react-router'
import { z } from 'zod'
import { SignIn } from '@/features/auth/sign-in'
import { authClient, fetchNeedsSetup } from '@/lib/auth-client'

export const Route = createFileRoute('/(auth)/sign-in')({
  // `.loose()` keeps the signed OAuth query when an AI app (Claude, ChatGPT) sent the teammate here to sign in.
  validateSearch: z.object({ redirect: z.string().optional() }).loose(),
  beforeLoad: async () => {
    if (await fetchNeedsSetup()) throw redirect({ to: '/setup' })
    const { data } = await authClient.getSession()
    if (data) throw redirect({ to: '/inbox' })
  },
  component: SignIn,
})
