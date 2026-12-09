import { type CallProblem, fetchLayer, problem, send } from '@harbor/http'
import { Effect, ManagedRuntime } from 'effect'
import type { HttpClient, HttpClientRequest } from 'effect/http'
import { ConnectorProblem } from './errors.ts'
import { assertPublicUrl, UnsafeUrlError } from './net.ts'

/**
 * How the store connectors (Shopify, WooCommerce) call a store, on @harbor/http. A store's address is the owner's
 * input, so it must be public, redirects included. The rest of the app still gets promises and ConnectorProblem.
 */

/** One store request: time limit, and "the store" in its messages. */
export const sendToStore = (request: HttpClientRequest.HttpClientRequest) => send(request, { name: 'the store' })

/** A store address, refused when it points at a private network. */
export const publicUrl = (raw: string, notFound: string) =>
  Effect.tryPromise({
    try: () => assertPublicUrl(raw, { httpsOnly: true }),
    catch: (err) =>
      err instanceof UnsafeUrlError ? problem(notFound, { status: 404 }) : problem('Couldn’t reach the store.'),
  })

const runtime = ManagedRuntime.make(fetchLayer({ manualRedirects: true }))

/** Runs a store call for the rest of the app: its result, or a ConnectorProblem with the owner's words. */
export const runStore = <A>(effect: Effect.Effect<A, CallProblem, HttpClient.HttpClient>) =>
  runtime.runPromise(effect.pipe(Effect.mapError((p) => new ConnectorProblem(p.message, p.status))))
