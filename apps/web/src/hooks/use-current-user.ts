import { useQuery } from '@tanstack/react-query'
import { shopsQuery } from '@/lib/api'
import { authClient } from '@/lib/auth-client'
import { useShopId } from '@/lib/shop'
import { getDisplayNameInitials } from '@/lib/utils'

/** The signed-in user, with their role in the current shop. Null while loading or signed out. */
export function useCurrentUser() {
  const { data } = authClient.useSession()
  const { data: shops } = useQuery(shopsQuery)
  const shopId = useShopId()
  const user = data?.user
  if (!user) return null
  const shop = shops?.shops.find((s) => s.id === shopId)
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    avatar: user.image ?? '',
    role: shop?.role ?? 'agent',
    initials: getDisplayNameInitials(user.name || user.email),
  }
}
