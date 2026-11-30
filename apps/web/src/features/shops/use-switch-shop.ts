import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { authClient } from '@/lib/auth-client'
import { setShopId } from '@/lib/shop'

/**
 * Moves this tab into another shop: drops everything loaded for the old one, remembers the choice for
 * new tabs, and lands in the new shop's inbox. The layout remounts on the change (see AuthenticatedLayout).
 */
export function useSwitchShop() {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  /** `setup`: a shop just created, straight into its setup at the shop step. `open`: where to land instead of the inbox. */
  return async (shopId: string, { setup = false, open }: { setup?: boolean; open?: () => Promise<unknown> } = {}) => {
    setShopId(shopId)
    queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== 'shops' })
    void queryClient.invalidateQueries({ queryKey: ['shops'] })
    void authClient.organization.setActive({ organizationId: shopId })
    if (open) await open()
    else await (setup ? navigate({ to: '/onboarding', search: { step: 'shop' } }) : navigate({ to: '/inbox' }))
  }
}
