import { authClient } from '@/lib/auth-client'
import { getDisplayNameInitials } from '@/lib/utils'

/** The signed-in user, with display helpers. Null while loading or signed out. */
export function useCurrentUser() {
  const { data } = authClient.useSession()
  const user = data?.user
  if (!user) return null
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    avatar: user.image ?? '',
    role: (user as { role?: string | null }).role ?? 'agent',
    initials: getDisplayNameInitials(user.name || user.email),
  }
}
