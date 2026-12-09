import { createHmac, randomBytes } from 'node:crypto'
import { decodeBody, problem, send, statusProblem } from '@harbor/http'
import { Duration, Effect, Schema } from 'effect'
import { HttpClientRequest } from 'effect/http'
import { beforePosting, type PostPhoto, type PublishPlug, runPublish } from './index.ts'

/**
 * Posting to the shop's X account with the four keys the owner made in X's developer console (OAuth 1.0a user
 * context, which never expires). X API v2: photos uploaded to /2/media/upload, a video in chunks
 * (initialize, append, finalize, then its status), then POST /2/tweets; a reply for the first comment;
 * public_metrics for likes, replies and followers. X charges per post, on the owner's own developer account.
 */

export type XKeys = { apiKey: string; apiSecret: string; accessToken: string; accessSecret: string }

const BASE = 'https://api.x.com/2'

/** RFC 3986 percent-encoding, as OAuth 1.0a signs. */
const enc = (s: string) =>
  encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)

/**
 * The Authorization header for one request (RFC 5849): the method, the address without its query, and the query's
 * and form body's parameters with the oauth ones, sorted, signed with HMAC-SHA1. JSON and multipart bodies aren't
 * signed.
 */
export function oauthHeader(
  keys: XKeys,
  method: string,
  url: string,
  formParams: Record<string, string> = {},
  at = { nonce: randomBytes(16).toString('hex'), timestamp: String(Math.floor(Date.now() / 1000)) },
) {
  const u = new URL(url)
  const oauth: Record<string, string> = {
    oauth_consumer_key: keys.apiKey,
    oauth_nonce: at.nonce,
    oauth_signature_method: 'HMAC-SHA1',
    oauth_timestamp: at.timestamp,
    oauth_token: keys.accessToken,
    oauth_version: '1.0',
  }
  const all: [string, string][] = [
    ...Object.entries(oauth),
    ...[...u.searchParams.entries()],
    ...Object.entries(formParams),
  ].map(([k, v]) => [enc(k), enc(v)] as [string, string])
  all.sort(([a, av], [b, bv]) => (a === b ? (av < bv ? -1 : 1) : a < b ? -1 : 1))
  const base = [
    method.toUpperCase(),
    enc(`${u.origin}${u.pathname}`),
    enc(all.map(([k, v]) => `${k}=${v}`).join('&')),
  ].join('&')
  const signature = createHmac('sha1', `${enc(keys.apiSecret)}&${enc(keys.accessSecret)}`)
    .update(base)
    .digest('base64')
  return `OAuth ${Object.entries({ ...oauth, oauth_signature: signature })
    .map(([k, v]) => `${enc(k)}="${enc(v)}"`)
    .join(', ')}`
}

const XError = Schema.Struct({
  title: Schema.optional(Schema.String),
  detail: Schema.optional(Schema.String),
  errors: Schema.optional(Schema.Array(Schema.Struct({ message: Schema.optional(Schema.String) }))),
})
const Data = <S extends Schema.Top>(s: S) => Schema.Struct({ data: s })
const MediaId = Data(Schema.Struct({ id: Schema.String }))
const Processing = Schema.Struct({
  data: Schema.optional(
    Schema.Struct({
      processing_info: Schema.optional(
        Schema.Struct({ state: Schema.String, check_after_secs: Schema.optional(Schema.Number) }),
      ),
    }),
  ),
})
const Me = Data(
  Schema.Struct({
    id: Schema.String,
    username: Schema.String,
    name: Schema.String,
    public_metrics: Schema.optional(Schema.Struct({ followers_count: Schema.Number })),
  }),
)
const Metrics = Data(
  Schema.Struct({
    public_metrics: Schema.Struct({
      like_count: Schema.Number,
      reply_count: Schema.Number,
      repost_count: Schema.Number,
      quote_count: Schema.Number,
      impression_count: Schema.optional(Schema.Number),
      bookmark_count: Schema.optional(Schema.Number),
    }),
  }),
)

const call = <S extends Schema.Top>(request: HttpClientRequest.HttpClientRequest, schema: S) =>
  Effect.gen(function* () {
    const res = yield* send(request, { name: 'X', timeout: '120 seconds' })
    if (res.status >= 400) {
      const reply = yield* decodeBody(res, XError, '').pipe(Effect.orElseSucceed(() => null))
      const reason = reply?.errors?.[0]?.message || reply?.detail || reply?.title
      const words =
        res.status === 402
          ? 'X: your developer account is out of credits. Add some in X’s developer console.'
          : `X: ${reason ?? `request failed (${res.status})`}`
      return yield* statusProblem(res.status, words)
    }
    return yield* decodeBody(res, schema, 'X answered in a way we didn’t expect.')
  })

/** How long to wait for X to get a video ready; tests set it to nothing. */
export const xWait = { between: Duration.seconds(5), tries: 60 }
/** Bytes per uploaded piece of a video (X takes 8 MB at most; its docs suggest 5). */
const CHUNK = 4 * 1024 * 1024

export function xClient(keys: XKeys) {
  const signed = (request: HttpClientRequest.HttpClientRequest, form?: Record<string, string>) =>
    request.pipe(HttpClientRequest.setHeader('authorization', oauthHeader(keys, request.method, request.url, form)))
  const get = (path: string) => signed(HttpClientRequest.get(`${BASE}/${path}`))
  const json = (path: string, body: unknown) =>
    signed(HttpClientRequest.post(`${BASE}/${path}`)).pipe(HttpClientRequest.bodyJsonUnsafe(body))
  const multipart = (path: string, form: FormData) =>
    signed(HttpClientRequest.post(`${BASE}/${path}`)).pipe(HttpClientRequest.bodyFormData(form))
  return { get, json, multipart, post: (path: string) => signed(HttpClientRequest.post(`${BASE}/${path}`)) }
}

/** The account the keys belong to: checks they work before they're saved. */
export const xProfile = (keys: XKeys) =>
  runPublish(call(xClient(keys).get('users/me?user.fields=public_metrics'), Me).pipe(Effect.map((r) => r.data)))

export function xAccount(keys: XKeys & { username: string }): PublishPlug {
  const x = xClient(keys)
  const blob = (photo: PostPhoto) => new Blob([Uint8Array.from(photo.bytes)], { type: photo.type })
  const uploadPhoto = (photo: PostPhoto) => {
    const form = new FormData()
    form.set('media', blob(photo), 'photo')
    form.set('media_category', 'tweet_image')
    return call(x.multipart('media/upload', form), MediaId).pipe(Effect.map((r) => r.data.id))
  }
  const uploadVideo = (video: PostPhoto) =>
    Effect.gen(function* () {
      const { id } = (yield* call(
        x.json('media/upload/initialize', {
          media_type: 'video/mp4',
          total_bytes: video.bytes.length,
          media_category: 'tweet_video',
        }),
        MediaId,
      )).data
      for (let i = 0, at = 0; at < video.bytes.length; i++, at += CHUNK) {
        const form = new FormData()
        form.set('segment_index', String(i))
        form.set('media', new Blob([Uint8Array.from(video.bytes.subarray(at, at + CHUNK))]), 'chunk')
        yield* call(x.multipart(`media/upload/${id}/append`, form), Schema.Unknown)
      }
      let state = (yield* call(x.post(`media/upload/${id}/finalize`), Processing)).data?.processing_info?.state
      for (let i = 0; state && state !== 'succeeded'; i++) {
        if (state === 'failed')
          return yield* Effect.fail(problem('X couldn’t use this video. Try an MP4 under 2 minutes.'))
        if (i >= xWait.tries)
          return yield* Effect.fail(
            problem('X is still working on this video. Try again in a few minutes.', { retryable: true }),
          )
        yield* Effect.sleep(xWait.between)
        state = (yield* call(x.get(`media/upload?command=STATUS&media_id=${id}`), Processing)).data?.processing_info
          ?.state
      }
      return id
    })
  const tweet = (body: Record<string, unknown>) =>
    call(x.json('tweets', body), Data(Schema.Struct({ id: Schema.String }))).pipe(Effect.map((r) => r.data.id))
  return {
    channel: 'x',
    publish: ({ caption, photos, video }) =>
      runPublish(
        Effect.gen(function* () {
          const media = video
            ? [yield* beforePosting(uploadVideo(video))]
            : yield* beforePosting(Effect.forEach(photos.slice(0, 4), uploadPhoto))
          const id = yield* tweet({ text: caption, ...(media.length ? { media: { media_ids: media } } : {}) })
          return { externalId: id, url: `https://x.com/${keys.username}/status/${id}` }
        }),
      ),
    comment: (externalId, message) =>
      runPublish(tweet({ text: message, reply: { in_reply_to_tweet_id: externalId } }).pipe(Effect.asVoid)),
    stats: (externalId) =>
      runPublish(
        call(x.get(`tweets/${encodeURIComponent(externalId)}?tweet.fields=public_metrics`), Metrics).pipe(
          Effect.map(({ data: { public_metrics: m } }) => ({
            likes: m.like_count,
            comments: m.reply_count,
            shares: m.repost_count + m.quote_count,
            ...(m.impression_count !== undefined ? { views: m.impression_count } : {}),
            ...(m.bookmark_count !== undefined ? { saves: m.bookmark_count } : {}),
          })),
        ),
      ),
    followers: () =>
      runPublish(
        call(x.get('users/me?user.fields=public_metrics'), Me).pipe(
          Effect.map((r) => r.data.public_metrics?.followers_count ?? 0),
        ),
      ),
  }
}
