import { createFileRoute, redirect } from '@tanstack/react-router'
import { AuthenticatedLayout } from '@/components/layout/authenticated-layout'
import { shopsQuery } from '@/lib/api'
import { authClient, fetchNeedsSetup } from '@/lib/auth-client'
import { setShopId } from '@/lib/shop'

export const Route = createFileRoute('/_authenticated')({
  beforeLoad: async ({ location, context }) => {
    const { data } = await authClient.getSession()
    if (!data) {
      if (await fetchNeedsSetup()) throw redirect({ to: '/setup' })
      throw redirect({ to: '/sign-in', search: { redirect: location.href } })
    }
    // The server answers with the shop this tab asked for, or the person's last or first shop.
    const { current } = await context.queryClient.ensureQueryData(shopsQuery)
    if (!current) throw redirect({ to: '/new-shop' })
    setShopId(current)
    return { user: data.user }
  },
  component: AuthenticatedLayout,
})
