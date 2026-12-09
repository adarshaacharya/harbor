import { createHmac, timingSafeEqual } from 'node:crypto'
import { env, publicUrl } from '@harbor/env'

/**
 * Who may create the owner account on a fresh install, so a stranger who finds the address first can't take it:
 * - `email`: only OWNER_EMAIL, the address given when installing.
 * - `code`: no email was given, so the setup link is needed (printed when the server starts).
 * - `open`: development, where the first visitor is the developer.
 */
export type OwnerClaim = 'email' | 'code' | 'open'

export const ownerClaim: OwnerClaim = env.OWNER_EMAIL ? 'email' : env.NODE_ENV === 'production' ? 'code' : 'open'

/** Worked out from the install's secret, so it is the same on every restart and nothing is stored. */
export const setupCode = createHmac('sha256', env.BETTER_AUTH_SECRET).update('owner-setup').digest('hex').slice(0, 32)

export const setupLink = `${publicUrl}/onboarding?setup=${setupCode}`

export function isSetupCode(given: unknown) {
  if (typeof given !== 'string') return false
  const a = Buffer.from(given.trim())
  const b = Buffer.from(setupCode)
  return a.length === b.length && timingSafeEqual(a, b)
}
