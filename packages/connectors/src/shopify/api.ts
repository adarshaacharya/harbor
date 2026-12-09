import { decodeBody, problem, retryCall, statusProblem } from '@harbor/http'
import { Effect, Schema } from 'effect'
import { HttpClientRequest } from 'effect/http'
import { publicUrl, runStore, sendToStore } from '../http.ts'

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

const NOT_FOUND = 'No Shopify store at that address.'
const NOT_A_STORE = 'Shopify didn’t answer like a store.'

const TokenReply = Schema.Struct({ access_token: Schema.String, expires_in: Schema.optional(Schema.Finite) })

/** Shopify's GraphQL envelope; `data` is each query's own shape. */
const GraphqlReply = Schema.Struct({
  data: Schema.optional(Schema.Unknown),
  errors: Schema.optional(
    Schema.Array(
      Schema.Struct({
        message: Schema.String,
        extensions: Schema.optional(Schema.Struct({ code: Schema.optional(Schema.String) })),
      }),
    ),
  ),
})

const storeUrl = (store: ShopifyStore, path: string) =>
  publicUrl(`https://${shopifyDomain(store.domain)}${path}`, NOT_FOUND)

/** Exchanged tokens, kept until a minute before Shopify expires them (about 24 hours). */
const tokens = new Map<string, { token: string; until: number }>()

const accessToken = Effect.fnUntraced(function* (store: ShopifyStore) {
  if (store.token) return store.token
  const key = `${store.domain}:${store.clientId}`
  const hit = tokens.get(key)
  if (hit && hit.until > Date.now()) return hit.token
  const url = yield* storeUrl(store, '/admin/oauth/access_token')
  const res = yield* sendToStore(
    HttpClientRequest.post(url).pipe(
      HttpClientRequest.acceptJson,
      HttpClientRequest.bodyUrlParams({
        grant_type: 'client_credentials',
        client_id: store.clientId ?? '',
        client_secret: store.clientSecret ?? '',
      }),
    ),
  )
  if (res.status === 404) return yield* problem(NOT_FOUND, { status: 404 })
  if (res.status >= 400) {
    return yield* statusProblem(
      res.status,
      res.status === 429 || res.status >= 500
        ? `Shopify answered with an error (${res.status}). Try again later.`
        : 'Shopify refused the app’s keys. Check the client ID and secret, and that the app is installed on this store.',
    )
  }
  const body = yield* decodeBody(res, TokenReply, NOT_A_STORE)
  tokens.set(key, { token: body.access_token, until: Date.now() + ((body.expires_in ?? 86_399) - 60) * 1000 })
  return body.access_token
})

/** One GraphQL Admin API call, as an Effect. Shopify's own error text comes through when it gives one. */
export const shopifyGraphql = <T>(store: ShopifyStore, query: string, variables: Record<string, unknown> = {}) =>
  Effect.gen(function* () {
    const url = yield* storeUrl(store, `/admin/api/${SHOPIFY_API_VERSION}/graphql.json`)
    const token = yield* accessToken(store)
    const res = yield* sendToStore(
      HttpClientRequest.post(url).pipe(
        HttpClientRequest.acceptJson,
        HttpClientRequest.setHeader('x-shopify-access-token', token),
        HttpClientRequest.bodyJsonUnsafe({ query, variables }),
      ),
    )
    if (res.status === 401 || res.status === 403) {
      return yield* problem(
        'Shopify refused the request. Check the app’s access (products, inventory, orders) and that it’s installed.',
        { status: res.status },
      )
    }
    if (res.status >= 400) {
      return yield* statusProblem(res.status, `Shopify answered with an error (${res.status}). Try again later.`)
    }
    const body = yield* decodeBody(res, GraphqlReply, NOT_A_STORE)
    // Over the store's query budget: Shopify ran nothing and says so with a 200.
    if (body.errors?.some((e) => e.extensions?.code === 'THROTTLED')) {
      return yield* problem('Shopify is busy right now. Try again in a moment.', { retryable: true, notRun: true })
    }
    if (body.errors?.length) return yield* problem(`Shopify: ${body.errors[0]?.message ?? 'error'}`)
    if (!body.data) return yield* problem(NOT_A_STORE)
    return body.data as T
  }).pipe(retryCall(/^\s*mutation\b/.test(query) ? 'once' : 'safe'))

/** One GraphQL Admin API call. Shopify's own error text comes through when it gives one. */
export const shopifyQuery = <T>(store: ShopifyStore, query: string, variables: Record<string, unknown> = {}) =>
  runStore(shopifyGraphql<T>(store, query, variables))

/** The store's name and currency, for checking a connection. */
export async function shopifyShop(store: ShopifyStore) {
  const data = await shopifyQuery<{ shop: { name: string; currencyCode: string } }>(
    store,
    'query { shop { name currencyCode } }',
  )
  return data.shop
}
