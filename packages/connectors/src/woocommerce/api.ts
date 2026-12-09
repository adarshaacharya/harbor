import { decodeBody, problem, retryCall, statusProblem } from '@harbor/http'
import { Effect, Option, Schema } from 'effect'
import { HttpClientRequest, type HttpMethod } from 'effect/http'
import { publicUrl, runStore, sendToStore } from '../http.ts'

/** A WooCommerce store's address and REST keys (WooCommerce → Settings → Advanced → REST API). */
export type WooStore = { url: string; key: string; secret: string }
/** What a connected store keeps encrypted: its keys, and the webhooks we added to it (when the app is reachable). */
export type WooCredentials = WooStore & { webhooks?: { secret: string; ids: number[] } }

/** "shop.com/" or "https://shop.com/wp-admin" → "https://shop.com", the base the REST API hangs off. */
export function wooBaseUrl(raw: string) {
  const url = new URL(/^https?:\/\//.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`)
  const path = url.pathname.replace(/\/(wp-admin|wp-json|shop)(\/.*)?$/, '').replace(/\/$/, '')
  return `${url.protocol}//${url.host}${path}`
}

/** What WooCommerce sends with an error, e.g. { code: "woocommerce_rest_invalid_coupon", message: "…" }. */
const ErrorReply = Schema.Struct({ message: Schema.optional(Schema.String) })

const NOT_FOUND = 'No WooCommerce store at that address. Check the address and that WooCommerce is on.'
/** WordPress sites often redirect (http → https, www); each hop is checked before following it. */
const MAX_HOPS = 3

/** One REST call, as an Effect: the parsed body and the list's page counts. */
export const wooRequest = <T>(
  store: WooStore,
  path: string,
  init: { method?: HttpMethod.HttpMethod; body?: unknown } = {},
) =>
  Effect.gen(function* () {
    let url = yield* publicUrl(`${wooBaseUrl(store.url)}/wp-json/wc/v3/${path}`, NOT_FOUND)
    const auth = `Basic ${Buffer.from(`${store.key}:${store.secret}`).toString('base64')}`
    for (let hop = 0; hop < MAX_HOPS; hop++) {
      const res = yield* sendToStore(
        HttpClientRequest.make(init.method ?? 'GET')(url).pipe(
          HttpClientRequest.acceptJson,
          HttpClientRequest.setHeader('authorization', auth),
          init.body === undefined ? (r) => r : HttpClientRequest.bodyJsonUnsafe(init.body),
        ),
      )
      const next = res.headers.location
      if (res.status >= 300 && res.status < 400 && next) {
        url = yield* publicUrl(new URL(next, url).href, NOT_FOUND)
        continue
      }
      if (res.status === 401 || res.status === 403) {
        return yield* problem('The store refused the keys. Check the consumer key and secret (Read/Write access).', {
          status: res.status,
        })
      }
      if (res.status === 404) return yield* problem(NOT_FOUND, { status: 404 })
      if (res.status >= 400) {
        // The store's own words when it gives them ("Coupon code "x" does not exist!"), else a generic line.
        const reply = yield* decodeBody(res, ErrorReply, '').pipe(Effect.option)
        const said = Option.getOrUndefined(reply)
          ?.message?.replace(/<[^>]+>/g, '')
          .replace(/&quot;/g, '"')
          .trim()
        return yield* statusProblem(
          res.status,
          said && res.status < 500 ? said : `The store answered with an error (${res.status}). Try again later.`,
        )
      }
      // Each endpoint's own shape is the caller's: here only that it answered with JSON.
      const body = yield* decodeBody(res, Schema.Unknown, 'The store didn’t answer like a WooCommerce store.')
      if (body === null) return yield* problem('The store didn’t answer like a WooCommerce store.')
      return {
        data: body as T,
        totalPages: Number(res.headers['x-wp-totalpages'] ?? 1) || 1,
        total: Number(res.headers['x-wp-total'] ?? 0) || 0,
      }
    }
    return yield* problem('The store address redirects too many times.')
  }).pipe(retryCall((init.method ?? 'GET') === 'GET' ? 'safe' : 'once'))

/**
 * One call to the store's REST API (wc/v3) with Basic auth over HTTPS. Only public addresses, redirects checked
 * again; errors say what to fix.
 */
export const wooFetch = <T>(
  store: WooStore,
  path: string,
  init: { method?: HttpMethod.HttpMethod; body?: unknown } = {},
) => runStore(wooRequest<T>(store, path, init))
