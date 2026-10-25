import { createFileRoute, redirect } from '@tanstack/react-router'
import { AuthenticatedLayout } from '@/components/layout/authenticated-layout'
import { authClient, fetchNeedsSetup } from '@/lib/auth-client'

export const Route = createFileRoute('/_authenticated')({
  beforeLoad: async ({ location }) => {
    const { data } = await authClient.getSession()
    if (data) return { user: data.user }
    if (await fetchNeedsSetup()) throw redirect({ to: '/setup' })
    throw redirect({ to: '/sign-in', search: { redirect: location.href } })
  },
  component: AuthenticatedLayout,
})
