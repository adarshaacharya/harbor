import { ONBOARDING_STEPS } from '@harbor/shared'
import { createFileRoute, redirect, useRouter } from '@tanstack/react-router'
import { z } from 'zod'
import { Onboarding } from '@/features/onboarding'
import { SetupLocked } from '@/features/onboarding/locked'
import { onboardingQuery, shopsQuery } from '@/lib/api'
import { authClient, checkSetupCode, fetchAuthConfig, type OwnerClaim } from '@/lib/auth-client'
import { setShopId } from '@/lib/shop'

// A shop's setup. On a fresh install it starts by creating the owner account; after that only owners and
// admins set a shop up, and finished shops go straight to the inbox.
export const Route = createFileRoute('/(auth)/onboarding')({
  validateSearch: z.object({
    step: z.enum(ONBOARDING_STEPS).optional(),
    preview: z.boolean().optional(),
    /** The code from a fresh install's setup link. */
    setup: z.string().max(100).optional(),
  }),
  beforeLoad: async ({ context, search }) => {
    const { data } = await authClient.getSession()
    if (!data) {
      const config = await fetchAuthConfig()
      if (!config.needsSetup) throw redirect({ to: '/sign-in' })
      const claim: OwnerClaim = config.claim ?? 'open'
      // Without an owner email, the install opens only with the code from its setup link.
      const locked = claim === 'code' && !(search.setup && (await checkSetupCode(search.setup)))
      return { fresh: true, claim, locked }
    }
    const { shops, current } = await context.queryClient.fetchQuery(shopsQuery)
    if (!current) throw redirect({ to: '/new-shop' })
    setShopId(current)
    if (shops.find((s) => s.id === current)?.role === 'agent') throw redirect({ to: '/inbox' })
    const status = await context.queryClient.fetchQuery(onboardingQuery)
    // In development, ?preview=true opens setup on a finished shop to look at it.
    if (status.completed && !(import.meta.env.DEV && search.preview)) throw redirect({ to: '/inbox' })
    return { fresh: false, claim: 'open' as OwnerClaim, locked: false }
  },
  component: OnboardingPage,
})

function OnboardingPage() {
  const { step, setup } = Route.useSearch()
  const { fresh, claim, locked } = Route.useRouteContext()
  const navigate = Route.useNavigate()
  const router = useRouter()
  if (locked) {
    return (
      <SetupLocked
        wrong={Boolean(setup)}
        onCode={(code) => void navigate({ search: (prev) => ({ ...prev, setup: code }), replace: true })}
      />
    )
  }
  return (
    <Onboarding
      step={step}
      fresh={fresh}
      owner={{ claim, code: setup }}
      onStep={(next) => void navigate({ search: (prev) => ({ ...prev, step: next }), replace: true })}
      // The account now exists: load the signed-in setup and carry on with the shop.
      onAccount={() => void router.invalidate().then(() => navigate({ search: { step: 'shop' }, replace: true }))}
    />
  )
}
