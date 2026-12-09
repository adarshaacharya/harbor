import { type CallProblem, decodeBody, fetchLayer, retryCall, send, statusProblem } from '@harbor/http'
import type { WhatsAppHealth } from '@harbor/shared'
import { Effect, ManagedRuntime, Schema } from 'effect'
import { type HttpClient, HttpClientRequest } from 'effect/http'

/** A WhatsApp number's standing with Meta, read from the phone number's Graph fields with the shop's own token. */
const Fields = Schema.Struct({
  quality_rating: Schema.optional(Schema.String),
  messaging_limit_tier: Schema.optional(Schema.String),
  status: Schema.optional(Schema.String),
})
const MetaError = Schema.Struct({ error: Schema.optional(Schema.Struct({ message: Schema.optional(Schema.String) })) })

/** Meta's tiers as a number of customers a day. */
const TIERS: Record<string, number> = {
  TIER_50: 50,
  TIER_250: 250,
  TIER_1K: 1000,
  TIER_10K: 10_000,
  TIER_100K: 100_000,
}

const read = Effect.fn('whatsappHealth')(function* (account: {
  phoneNumberId: string
  accessToken: string
  graphVersion: string
}): Effect.fn.Return<WhatsAppHealth, CallProblem, HttpClient.HttpClient> {
  const request = HttpClientRequest.get(
    `https://graph.facebook.com/${account.graphVersion}/${encodeURIComponent(account.phoneNumberId)}?fields=quality_rating,messaging_limit_tier,status`,
  ).pipe(HttpClientRequest.bearerToken(account.accessToken))
  const res = yield* send(request, { name: 'WhatsApp', timeout: '15 seconds' })
  if (res.status >= 400) {
    const reply = yield* decodeBody(res, MetaError, '').pipe(Effect.orElseSucceed(() => null))
    return yield* statusProblem(res.status, `WhatsApp: ${reply?.error?.message ?? `request failed (${res.status})`}`)
  }
  const body = yield* decodeBody(res, Fields, 'WhatsApp answered in a way we didn’t expect.')
  const quality = body.quality_rating?.toUpperCase()
  return {
    quality: quality === 'GREEN' || quality === 'YELLOW' || quality === 'RED' ? quality : 'UNKNOWN',
    dailyLimit: body.messaging_limit_tier ? (TIERS[body.messaging_limit_tier] ?? null) : null,
    status: body.status ?? null,
  }
}, retryCall('safe'))

const RANK: Record<WhatsAppHealth['quality'], number> = { GREEN: 3, YELLOW: 2, RED: 1, UNKNOWN: 3 }

/** Worse than before: a lower rating, or the number newly flagged. */
export const gotWorse = (before: WhatsAppHealth | undefined, now: WhatsAppHealth) =>
  (before ? RANK[now.quality] < RANK[before.quality] : RANK[now.quality] < RANK.GREEN) ||
  (now.status === 'FLAGGED' && before?.status !== 'FLAGGED')

const runtime = ManagedRuntime.make(fetchLayer())

/** The number's health now; throws with WhatsApp's words when it can't be read. */
export const whatsappHealth = (account: { phoneNumberId: string; accessToken: string; graphVersion: string }) =>
  runtime.runPromise(read(account).pipe(Effect.mapError((p) => new Error(p.message))))
