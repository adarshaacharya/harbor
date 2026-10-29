import { ONBOARDING_STEPS } from '@omni/shared'
import { createFileRoute, redirect } from '@tanstack/react-router'
import { z } from 'zod'
import { Onboarding } from '@/features/onboarding'
import { onboardingQuery, shopsQuery } from '@/lib/api'
import { authClient } from '@/lib/auth-client'
import { setShopId } from '@/lib/shop'

// A new shop's setup. Only owners and admins set a shop up; finished shops go straight to the inbox.
export const Route = createFileRoute('/(auth)/onboarding')({
  validateSearch: z.object({ step: z.enum(ONBOARDING_STEPS).optional() }),
  beforeLoad: async ({ context }) => {
    const { data } = await authClient.getSession()
    if (!data) throw redirect({ to: '/sign-in' })
    const { shops, current } = await context.queryClient.ensureQueryData(shopsQuery)
    if (!current) throw redirect({ to: '/new-shop' })
    setShopId(current)
    if (shops.find((s) => s.id === current)?.role === 'agent') throw redirect({ to: '/inbox' })
    const status = await context.queryClient.fetchQuery(onboardingQuery)
    if (status.completed) throw redirect({ to: '/inbox' })
  },
  component: OnboardingPage,
})

function OnboardingPage() {
  const { step } = Route.useSearch()
  const navigate = Route.useNavigate()
  return <Onboarding step={step} onStep={(next) => void navigate({ search: { step: next }, replace: true })} />
}
