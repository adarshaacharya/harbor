import { oauthProviderClient } from '@better-auth/oauth-provider/client'
import { ac, roles, shopAc, shopRoles } from '@omni/shared/permissions'
import { adminClient, emailOTPClient, inferAdditionalFields, organizationClient } from 'better-auth/client/plugins'
import { createAuthClient } from 'better-auth/react'

// Same origin as the app: the server (or the Vite proxy in development) serves /api/auth.
export const authClient = createAuthClient({
  plugins: [
    adminClient({ ac, roles }),
    organizationClient({ ac: shopAc, roles: shopRoles }),
    // Confirming a new account's email with a 6-digit code.
    emailOTPClient(),
    // On the sign-in and consent pages of an AI app's connect flow, sends the signed OAuth query along.
    oauthProviderClient(),
    inferAdditionalFields({
      user: {
        mustChangePassword: { type: 'boolean', input: false },
        emailAlerts: { type: 'boolean', input: true, required: false },
      },
    }),
  ],
})

/** What this install offers before sign-in: whether it still needs its owner, and whether it can send email. */
export async function fetchAuthConfig(): Promise<{ needsSetup: boolean; email: boolean }> {
  const res = await fetch('/api/setup')
  if (!res.ok) return { needsSetup: false, email: false }
  return res.json()
}

export const fetchNeedsSetup = async () => (await fetchAuthConfig()).needsSetup
