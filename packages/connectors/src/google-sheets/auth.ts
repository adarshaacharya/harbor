import { decryptSecret } from '@harbor/db'
import { env, publicUrl } from '@harbor/env'
import { ConnectorProblem } from '../errors.ts'

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke'
/**
 * drive.file: only the files the owner picks in Google's picker (Google's recommended, non-sensitive scope), not
 * their whole Drive. openid + email: which account connected, to show on the page.
 */
const SCOPES = ['openid', 'email', 'https://www.googleapis.com/auth/drive.file']

/** Whether this install has a Google app set up (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_API_KEY). */
export const googleReady = () => Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.GOOGLE_API_KEY)

export const googleRedirectUri = () => `${publicUrl}/api/catalog-source/google/callback`

function app() {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.GOOGLE_API_KEY) {
    throw new ConnectorProblem('Google isn’t set up on this install.')
  }
  return { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET, apiKey: env.GOOGLE_API_KEY }
}

/** Google's sign-in page, asking for offline access so the worker can sync while nobody is signed in. */
export function googleAuthUrl(state: string) {
  const params = new URLSearchParams({
    client_id: app().clientId,
    redirect_uri: googleRedirectUri(),
    response_type: 'code',
    scope: SCOPES.join(' '),
    access_type: 'offline',
    // Always ask, so Google hands out a refresh token even to an account that connected before.
    prompt: 'consent',
    include_granted_scopes: 'true',
    state,
  })
  return `${AUTH_URL}?${params}`
}

type TokenResponse = {
  access_token?: string
  refresh_token?: string
  expires_in?: number
  id_token?: string
  error?: string
}

async function token(body: Record<string, string>) {
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body),
    signal: AbortSignal.timeout(15_000),
  })
  const data = (await res.json().catch(() => ({}))) as TokenResponse
  if (data.error === 'invalid_grant') {
    throw new ConnectorProblem('Google access was removed or expired. Connect Google again.')
  }
  if (!res.ok || !data.access_token) throw new Error(`Google token request failed (${res.status} ${data.error ?? ''})`)
  return data as TokenResponse & { access_token: string }
}

/** The account's email from Google's id token (received straight from Google over TLS, only shown to the owner). */
function emailOf(idToken?: string) {
  try {
    const payload = JSON.parse(Buffer.from(idToken?.split('.')[1] ?? '', 'base64url').toString('utf8'))
    return typeof payload.email === 'string' ? payload.email : null
  } catch {
    return null
  }
}

/** Swaps the code from Google's redirect for long-lived access (a refresh token) and the account's email. */
export async function exchangeGoogleCode(code: string) {
  const { clientId, clientSecret } = app()
  const data = await token({
    code,
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: googleRedirectUri(),
    grant_type: 'authorization_code',
  })
  if (!data.refresh_token) throw new ConnectorProblem('Google didn’t grant lasting access. Try connecting again.')
  return { refreshToken: data.refresh_token, email: emailOf(data.id_token) }
}

/** Short-lived access tokens, kept until a minute before they expire. */
const cache = new Map<string, { token: string; until: number }>()

/** An access token for a connected source (its refresh token, encrypted, is what's stored). */
export async function googleAccessToken(source: { id: string; credentialsEncrypted: string }) {
  const hit = cache.get(source.id)
  if (hit && hit.until > Date.now()) return hit.token
  const { clientId, clientSecret } = app()
  const data = await token({
    refresh_token: decryptSecret(source.credentialsEncrypted),
    client_id: clientId,
    client_secret: clientSecret,
    grant_type: 'refresh_token',
  })
  cache.set(source.id, { token: data.access_token, until: Date.now() + ((data.expires_in ?? 3600) - 60) * 1000 })
  return data.access_token
}

/** Tells Google to drop the app's access, when the owner disconnects. Best effort. */
export async function revokeGoogle(source: { id: string; credentialsEncrypted: string }) {
  cache.delete(source.id)
  await fetch(REVOKE_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token: decryptSecret(source.credentialsEncrypted) }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => undefined)
}

/** What the browser needs to open Google's picker: a fresh access token, the API key and the app's project number. */
export async function googlePickerConfig(source: { id: string; credentialsEncrypted: string }) {
  const { clientId, apiKey } = app()
  return { accessToken: await googleAccessToken(source), apiKey, appId: clientId.split('-')[0] ?? '' }
}
