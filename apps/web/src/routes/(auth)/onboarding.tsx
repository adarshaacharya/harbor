import { ONBOARDING_STEPS } from '@omni/shared'
import { createFileRoute, redirect, useRouter } from '@tanstack/react-router'
import { z } from 'zod'
import { Onboarding } from '@/features/onboarding'
import { onboardingQuery, shopsQuery } from '@/lib/api'
import { authClient, fetchNeedsSetup } from '@/lib/auth-client'
import { setShopId } from '@/lib/shop'

// A shop's setup. On a fresh install it starts by creating the owner account; after that only owners and
// admins set a shop up, and finished shops go straight to the inbox.
export const Route = createFileRoute('/(auth)/onboarding')({
  validateSearch: z.object({ step: z.enum(ONBOARDING_STEPS).optional(), preview: z.boolean().optional() }),
  beforeLoad: async ({ context, search }) => {
    const { data } = await authClient.getSession()
    if (!data) {
      if (await fetchNeedsSetup()) return { fresh: true }
      throw redirect({ to: '/sign-in' })
    }
    const { shops, current } = await context.queryClient.fetchQuery(shopsQuery)
    if (!current) throw redirect({ to: '/new-shop' })
    setShopId(current)
    if (shops.find((s) => s.id === current)?.role === 'agent') throw redirect({ to: '/inbox' })
    const status = await context.queryClient.fetchQuery(onboardingQuery)
    // In development, ?preview=true opens setup on a finished shop to look at it.
    if (status.completed && !(import.meta.env.DEV && search.preview)) throw redirect({ to: '/inbox' })
    return { fresh: false }
  },
  component: OnboardingPage,
})

function OnboardingPage() {
  const { step } = Route.useSearch()
  const { fresh } = Route.useRouteContext()
  const navigate = Route.useNavigate()
  const router = useRouter()
  return (
    <Onboarding
      step={step}
      fresh={fresh}
      onStep={(next) => void navigate({ search: (prev) => ({ ...prev, step: next }), replace: true })}
      // The account now exists: load the signed-in setup and carry on with the shop.
      onAccount={() => void router.invalidate().then(() => navigate({ search: { step: 'shop' }, replace: true }))}
    />
  )
}
