import { createFileRoute, redirect } from '@tanstack/react-router'
import { z } from 'zod'
import { ConnectApp } from '@/features/auth/connect'
import { authClient } from '@/lib/auth-client'

// The consent page of an AI app's connect flow. The query is signed by the server; it is sent back as is.
export const Route = createFileRoute('/(auth)/connect')({
  validateSearch: z.object({ client_id: z.string().optional(), scope: z.string().optional() }).loose(),
  beforeLoad: async () => {
    const { data } = await authClient.getSession()
    if (!data) throw redirect({ to: '/sign-in' })
  },
  component: ConnectApp,
})
