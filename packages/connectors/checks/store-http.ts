/**
 * Checks the store connectors' HTTP behaviour against a fake store, no real Shopify or WooCommerce needed:
 * passing problems are retried, a change is never sent twice unless the store said it didn't run it, and refusals
 * stop at once with the owner's words. Needs DNS (store addresses are checked to be public).
 *
 *   pnpm --filter @harbor/connectors check:http
 */

import { log } from '@harbor/log'
import { Effect, Layer } from 'effect'
import { HttpClient, HttpClientResponse } from 'effect/http'
import { shopifyGraphql } from '../src/shopify/api.ts'
import { wooRequest } from '../src/woocommerce/api.ts'

type Reply = { status?: number; body?: unknown; headers?: Record<string, string> }

/** A store that gives these replies in turn, and counts the calls it got. */
function fakeStore(...replies: Reply[]) {
  const calls: string[] = []
  const layer = Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request, url) => {
      calls.push(`${request.method} ${url.href}`)
      const reply = replies[Math.min(calls.length - 1, replies.length - 1)] ?? {}
      const response = new Response(reply.body === undefined ? null : JSON.stringify(reply.body), {
        status: reply.status ?? 200,
        headers: { 'content-type': 'application/json', ...reply.headers },
      })
      return Effect.succeed(HttpClientResponse.fromWeb(request, response))
    }),
  )
  return { calls, layer }
}

const run = <A, E>(effect: Effect.Effect<A, E, HttpClient.HttpClient>, layer: Layer.Layer<HttpClient.HttpClient>) =>
  Effect.runPromise(effect.pipe(Effect.provide(layer), Effect.result))

let passed = 0
let total = 0
const check = (name: string, ok: boolean, detail = '') => {
  total++
  if (ok) passed++
  log.info(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}

const shop = { domain: 'dev-commerce-apo8vre9.myshopify.com', token: 'test' }
const woo = { url: 'https://example.com', key: 'k', secret: 's' }
const throttled = { body: { errors: [{ message: 'Throttled', extensions: { code: 'THROTTLED' } }] } }
const ok = { body: { data: { shop: { name: 'Dev' } } } }
const failure = (r: { _tag: string; failure?: unknown }) =>
  r._tag === 'Failure' ? (r.failure as { message: string }).message : ''

log.info('# Store HTTP checks\n')
{
  const store = fakeStore(throttled, ok)
  const r = await run(shopifyGraphql(shop, 'query { shop { name } }'), store.layer)
  check('Shopify busy (THROTTLED): waits and tries again', r._tag === 'Success' && store.calls.length === 2)
}
{
  const store = fakeStore({ status: 503 }, { status: 503 }, ok)
  const r = await run(shopifyGraphql(shop, 'query { shop { name } }'), store.layer)
  check('Shopify briefly down on a read: retried until it answers', r._tag === 'Success' && store.calls.length === 3)
}
{
  const store = fakeStore({ status: 503 }, ok)
  const r = await run(shopifyGraphql(shop, 'mutation { refundCreate { id } }'), store.layer)
  check('Shopify down on a change: not sent twice', r._tag === 'Failure' && store.calls.length === 1)
}
{
  const store = fakeStore(throttled, ok)
  const r = await run(shopifyGraphql(shop, 'mutation { refundCreate { id } }'), store.layer)
  check('Shopify busy on a change it didn’t run: sent again', r._tag === 'Success' && store.calls.length === 2)
}
{
  const store = fakeStore({ status: 401 })
  const r = await run(shopifyGraphql(shop, 'query { shop { name } }'), store.layer)
  check(
    'Shopify refuses the keys: stops at once with what to check',
    store.calls.length === 1 && failure(r).includes('Check the app’s access'),
    failure(r),
  )
}
{
  const store = fakeStore({ status: 500 }, { body: [] })
  const r = await run(wooRequest(woo, 'orders', { method: 'POST', body: {} }), store.layer)
  check('WooCommerce error on a new order: not sent twice', r._tag === 'Failure' && store.calls.length === 1)
}
{
  const store = fakeStore({ status: 502 }, { body: [{ id: 1 }], headers: { 'x-wp-totalpages': '4' } })
  const r = await run(wooRequest<unknown[]>(woo, 'products'), store.layer)
  check(
    'WooCommerce briefly down on a read: retried, page count kept',
    r._tag === 'Success' && r.success.totalPages === 4 && store.calls.length === 2,
  )
}
{
  const store = fakeStore({ status: 400, body: { message: 'Coupon code &quot;X&quot; does not exist!' } })
  const r = await run(wooRequest(woo, 'coupons'), store.layer)
  check('WooCommerce says why: the owner gets its words', failure(r) === 'Coupon code "X" does not exist!', failure(r))
}
{
  const store = fakeStore({ status: 301, headers: { location: 'https://10.0.0.5/wp-json/wc/v3/products' } })
  const r = await run(wooRequest(woo, 'products'), store.layer)
  check(
    'WooCommerce redirects to a private address: refused, not followed',
    r._tag === 'Failure' && store.calls.length === 1,
    failure(r),
  )
}

{
  const store = fakeStore({ body: { token: 'not what Shopify sends' } })
  const r = await run(
    shopifyGraphql({ domain: shop.domain, clientId: 'id', clientSecret: 'secret' }, 'query { shop { name } }'),
    store.layer,
  )
  check(
    'Shopify answers oddly for a token: says so, no crash',
    failure(r) === 'Shopify didn’t answer like a store.',
    failure(r),
  )
}
{
  const store = fakeStore({ body: { errors: 'not a list' } })
  const r = await run(shopifyGraphql(shop, 'query { shop { name } }'), store.layer)
  check(
    'Shopify answer in the wrong shape: says so, no crash',
    failure(r) === 'Shopify didn’t answer like a store.',
    failure(r),
  )
}

log.info(`\n${passed}/${total} passed`)
process.exit(passed === total ? 0 : 1)
