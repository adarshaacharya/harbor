import { ConnectorProblem } from '../errors.ts'
import { assertPublicUrl, UnsafeUrlError } from '../net.ts'

/** The Admin API version this connector speaks. Shopify keeps each for a year; bump it yearly. */
export const SHOPIFY_API_VERSION = '2026-01'

/**
 * How a shop reaches its Shopify store: an app from the Dev Dashboard (client ID and secret, exchanged for a
 * 24-hour token), or a legacy custom app's Admin API token, which keeps working for stores that have one.
 */
export type ShopifyStore = {
  domain: string
  /** Our webhook subscriptions, when the store can reach this app. */
  webhooks?: { ids: string[] }
} & (
  | { clientId: string; clientSecret: string; token?: undefined }
  | { token: string; clientId?: undefined; clientSecret?: undefined }
)

/** "My Shop", "my-shop.myshopify.com" or "https://my-shop.myshopify.com/admin" → "my-shop.myshopify.com". */
export function shopifyDomain(raw: string) {
  const host = raw
    .trim()
    .replace(/^https?:\/\//, '')
    .split('/')[0]
    ?.toLowerCase()
  if (!host) return ''
  return host.endsWith('.myshopify.com') ? host : `${host.replace(/\.myshopify\.com$/, '')}.myshopify.com`
}

async function storeUrl(store: ShopifyStore, path: string) {
  try {
    return await assertPublicUrl(`https://${shopifyDomain(store.domain)}${path}`, { httpsOnly: true })
  } catch (err) {
    if (err instanceof UnsafeUrlError) throw new ConnectorProblem('No Shopify store at that address.', 404)
    throw err
  }
}

/** Exchanged tokens, kept until a minute before Shopify expires them (about 24 hours). */
const tokens = new Map<string, { token: string; until: number }>()

async function accessToken(store: ShopifyStore) {
  if (store.token) return store.token
  const key = `${store.domain}:${store.clientId}`
  const hit = tokens.get(key)
  if (hit && hit.until > Date.now()) return hit.token
  const url = await storeUrl(store, '/admin/oauth/access_token')
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: store.clientId ?? '',
      client_secret: store.clientSecret ?? '',
    }),
    signal: AbortSignal.timeout(20_000),
  }).catch(() => null)
  if (!res) throw new ConnectorProblem('Couldn’t reach the store.')
  if (res.status === 404) throw new ConnectorProblem('No Shopify store at that address.', 404)
  if (!res.ok) {
    throw new ConnectorProblem(
      'Shopify refused the app’s keys. Check the client ID and secret, and that the app is installed on this store.',
      res.status,
    )
  }
  const body = (await res.json()) as { access_token: string; expires_in?: number }
  tokens.set(key, { token: body.access_token, until: Date.now() + ((body.expires_in ?? 86_399) - 60) * 1000 })
  return body.access_token
}

/** One GraphQL Admin API call. Shopify's own error text comes through when it gives one. */
export async function shopifyQuery<T>(store: ShopifyStore, query: string, variables: Record<string, unknown> = {}) {
  const url = await storeUrl(store, `/admin/api/${SHOPIFY_API_VERSION}/graphql.json`)
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json',
      'x-shopify-access-token': await accessToken(store),
    },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(30_000),
  }).catch(() => null)
  if (!res) throw new ConnectorProblem('Couldn’t reach the store.')
  if (res.status === 401 || res.status === 403) {
    throw new ConnectorProblem(
      'Shopify refused the request. Check the app’s access (products, inventory, orders) and that it’s installed.',
      res.status,
    )
  }
  if (!res.ok)
    throw new ConnectorProblem(`Shopify answered with an error (${res.status}). Try again later.`, res.status)
  const body = (await res.json()) as { data?: T; errors?: { message: string }[] }
  if (body.errors?.length) throw new ConnectorProblem(`Shopify: ${body.errors[0]?.message ?? 'error'}`)
  if (!body.data) throw new ConnectorProblem('Shopify didn’t answer like a store.')
  return body.data
}

/** The store's name and currency, for checking a connection. */
export async function shopifyShop(store: ShopifyStore) {
  const data = await shopifyQuery<{ shop: { name: string; currencyCode: string } }>(
    store,
    'query { shop { name currencyCode } }',
  )
  return data.shop
}
