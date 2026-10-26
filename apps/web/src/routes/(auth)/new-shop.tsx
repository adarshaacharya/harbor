import { createFileRoute, redirect } from '@tanstack/react-router'
import { NewShop } from '@/features/shops/new-shop'
import { authClient } from '@/lib/auth-client'

export const Route = createFileRoute('/(auth)/new-shop')({
  beforeLoad: async () => {
    const { data } = await authClient.getSession()
    if (!data) throw redirect({ to: '/sign-in' })
  },
  component: NewShop,
})
