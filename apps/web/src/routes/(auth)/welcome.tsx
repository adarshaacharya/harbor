import { createFileRoute, redirect } from '@tanstack/react-router'
import { Welcome } from '@/features/auth/welcome'
import { shopsQuery } from '@/lib/api'
import { authClient } from '@/lib/auth-client'
import { setShopId } from '@/lib/shop'

export const Route = createFileRoute('/(auth)/welcome')({
  beforeLoad: async ({ context }) => {
    const { data } = await authClient.getSession()
    if (!data) throw redirect({ to: '/sign-in' })
    if (!data.user.mustChangePassword) throw redirect({ to: '/inbox' })
    const { current } = await context.queryClient.ensureQueryData(shopsQuery)
    if (current) setShopId(current)
  },
  component: Welcome,
})
