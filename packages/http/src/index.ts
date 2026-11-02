import { Effect, Layer, Schedule, Schema } from 'effect'
import { FetchHttpClient, HttpClient, type HttpClientRequest, HttpClientResponse } from 'effect/http'

/**
 * Calls to outside services (stores, payment providers), written with Effect: one HTTP client, a time limit per
 * call, and retries only where a second try can't do something twice. Each package turns a CallProblem into its
 * own error for the rest of the app.
 */

/** An outside call that failed, in words the owner can act on. */
export class CallProblem extends Schema.TaggedError<CallProblem>()('CallProblem', {
  message: Schema.String,
  /** The service's HTTP status, when it answered. */
  status: Schema.optional(Schema.Number),
  /** Likely to pass if tried again: the service was busy, slow or briefly down. */
  retryable: Schema.Boolean,
  /** The service didn't run the call at all (it asked us to slow down), so even a change is safe to send again. */
  notRun: Schema.Boolean,
}) {}

export const problem = (message: string, options: { status?: number; retryable?: boolean; notRun?: boolean } = {}) =>
  new CallProblem({
    message,
    status: options.status,
    retryable: options.retryable ?? false,
    notRun: options.notRun ?? false,
  })

/** 429 and 5xx pass on their own; 429 means the service didn't run the call. */
export const statusProblem = (status: number, message: string) =>
  problem(message, { status, retryable: status === 429 || status >= 500, notRun: status === 429 })

/** Who is being called, for the messages: "the store", "Khalti". */
const capitalized = (name: string) => name.charAt(0).toUpperCase() + name.slice(1)

/** Sends one request with a time limit; failing to connect or answer in time is worth another try. */
export const send = (
  request: HttpClientRequest.HttpClientRequest,
  options: { name: string; timeout?: `${number} seconds` },
) =>
  Effect.gen(function* () {
    const client = yield* HttpClient.HttpClient
    return yield* client.execute(request).pipe(
      Effect.mapError(() => problem(`Couldn’t reach ${options.name}.`, { retryable: true })),
      Effect.timeoutOrElse({
        duration: options.timeout ?? '30 seconds',
        orElse: () =>
          Effect.fail(problem(`${capitalized(options.name)} took too long to answer. Try again.`, { retryable: true })),
      }),
    )
  })

/** An answer checked against what it should look like; anything else is `message`, not a crash later. */
export const decodeBody = <S extends Schema.Top>(
  res: HttpClientResponse.HttpClientResponse,
  schema: S,
  message: string,
) => HttpClientResponse.schemaBodyJson(schema)(res).pipe(Effect.mapError(() => problem(message)))

/**
 * Busy, slow or briefly down: wait a little longer each time, up to three more tries. A "once" call (an order, a
 * refund, a new payment) is only sent again when the service said it didn't run it, so it can't happen twice;
 * a "safe" call (a read, or a change with an idempotency key) always may be.
 */
export const retryCall =
  (kind: 'safe' | 'once') =>
  <A, R>(call: Effect.Effect<A, CallProblem, R>) =>
    Effect.retry(call, {
      schedule: Schedule.exponential('500 millis').pipe(Schedule.jittered),
      times: 3,
      while: (p) => p.retryable && (kind === 'safe' || p.notRun),
    })

/** Fetch; with `manualRedirects` each redirect comes back to the caller, to check the next address first. */
export const fetchLayer = (options: { manualRedirects?: boolean } = {}) =>
  options.manualRedirects
    ? FetchHttpClient.layer.pipe(Layer.provide(Layer.succeed(FetchHttpClient.RequestInit, { redirect: 'manual' })))
    : FetchHttpClient.layer
