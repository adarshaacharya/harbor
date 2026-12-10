import { createFileRoute, redirect } from '@tanstack/react-router'
import { z } from 'zod'
import { AuthenticatedLayout } from '@/components/layout/authenticated-layout'
import { RootError } from '@/features/errors/general-error'
import { onboardingQuery, shopsQuery } from '@/lib/api'
import { currentSession, fetchNeedsSetup } from '@/lib/auth-client'
import { setShopId } from '@/lib/shop'

export const Route = createFileRoute('/_authenticated')({
  // The assistant panel, open on any page (see use-ask-panel.ts); other params belong to the pages.
  validateSearch: z.looseObject({
    ask: z.string().max(100).optional().catch(undefined),
    askAgent: z.string().max(60).optional().catch(undefined),
  }),
  beforeLoad: async ({ location, context }) => {
    const data = await currentSession()
    if (!data) {
      if (await fetchNeedsSetup()) throw redirect({ to: '/onboarding' })
      throw redirect({ to: '/sign-in', search: { redirect: location.href } })
    }
    // Someone given a temporary password picks their own first.
    if (data.user.mustChangePassword) throw redirect({ to: '/welcome' })
    // The server answers with the shop this tab asked for, or the person's last or first shop.
    const { shops, current } = await context.queryClient.ensureQueryData(shopsQuery)
    if (!current) throw redirect({ to: '/new-shop' })
    setShopId(current)
    // A shop that isn't set up yet opens on setup for its owners; agents wait in the inbox.
    if (shops.find((s) => s.id === current)?.role !== 'agent') {
      const status = await context.queryClient.ensureQueryData(onboardingQuery)
      if (!status.completed) throw redirect({ to: '/onboarding' })
    }
    return { user: data.user }
  },
  component: AuthenticatedLayout,
  // Fails before the menu exists (session, shops), so the error takes the whole screen.
  errorComponent: RootError,
})
