import { ac, roles, shopAc, shopRoles } from '@omni/shared/permissions'
import { adminClient, organizationClient } from 'better-auth/client/plugins'
import { createAuthClient } from 'better-auth/react'

// Same origin as the app: the server (or the Vite proxy in development) serves /api/auth.
export const authClient = createAuthClient({
  plugins: [adminClient({ ac, roles }), organizationClient({ ac: shopAc, roles: shopRoles })],
})

export async function fetchNeedsSetup() {
  const res = await fetch('/api/setup')
  if (!res.ok) return false
  return ((await res.json()) as { needsSetup: boolean }).needsSetup
}
