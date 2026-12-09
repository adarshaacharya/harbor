import { decodeBody, problem, send, statusProblem } from '@harbor/http'
import { Duration, Effect, Schema } from 'effect'
import { HttpClientRequest } from 'effect/http'
import { beforePosting, type PostPhoto, type PublishPlug, runPublish } from './index.ts'

/**
 * Posting to the shop's Threads account with the long-lived token the owner pasted (Threads API: a container per
 * photo or video, a carousel container for several, then threads_publish; a reply for the first comment; insights
 * for likes, replies and followers). Threads fetches media from a public address, like Instagram.
 */

const ThreadsError = Schema.Struct({
  error: Schema.optional(
    Schema.Struct({ message: Schema.optional(Schema.String), error_user_msg: Schema.optional(Schema.String) }),
  ),
})
const Id = Schema.Struct({ id: Schema.String })
const Status = Schema.Struct({ status: Schema.optional(Schema.String), error_message: Schema.optional(Schema.String) })
const Metrics = Schema.Struct({
  data: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      values: Schema.optional(Schema.Array(Schema.Struct({ value: Schema.Number }))),
      total_value: Schema.optional(Schema.Struct({ value: Schema.Number })),
    }),
  ),
})
const Profile = Schema.Struct({ id: Schema.String, username: Schema.String, name: Schema.optional(Schema.String) })
const Token = Schema.Struct({ access_token: Schema.String, expires_in: Schema.optional(Schema.Number) })
const Permalink = Schema.Struct({ permalink: Schema.optional(Schema.String) })

const BASE = 'https://graph.threads.net/v1.0'

const call = <S extends Schema.Top>(request: HttpClientRequest.HttpClientRequest, schema: S) =>
  Effect.gen(function* () {
    const res = yield* send(request, { name: 'Threads', timeout: '60 seconds' })
    if (res.status >= 400) {
      const reply = yield* decodeBody(res, ThreadsError, '').pipe(Effect.orElseSucceed(() => null))
      const reason = reply?.error?.error_user_msg || reply?.error?.message
      return yield* statusProblem(res.status, `Threads: ${reason ?? `request failed (${res.status})`}`)
    }
    return yield* decodeBody(res, schema, 'Threads answered in a way we didn’t expect.')
  })

const get = (token: string, path: string) =>
  HttpClientRequest.get(`${BASE}/${path}`).pipe(HttpClientRequest.bearerToken(token))
const post = (token: string, path: string, params: Record<string, string>) =>
  HttpClientRequest.post(`${BASE}/${path}`).pipe(
    HttpClientRequest.bearerToken(token),
    HttpClientRequest.bodyUrlParams(params),
  )

/** How long to wait for Threads to get a container ready; tests set it to nothing. */
export const threadsWait = { between: Duration.seconds(5), tries: 6, videoTries: 60 }

export type ThreadsAccount = { userId: string; accessToken: string; username: string }

/** The account a pasted token belongs to: checks it works before it's saved. */
export const threadsProfile = (accessToken: string) =>
  runPublish(call(get(accessToken, 'me?fields=id,username,name'), Profile))

/**
 * A fresh 60-day token for one at least a day old (Threads' refresh). Saved again each week, so a working account
 * never runs out.
 */
export const refreshThreadsToken = (accessToken: string) =>
  runPublish(
    call(
      HttpClientRequest.get(
        `https://graph.threads.net/refresh_access_token?grant_type=th_refresh_token&access_token=${encodeURIComponent(accessToken)}`,
      ),
      Token,
    ),
  )

/** Words alone, one photo or video, or several as a carousel (Threads takes 2 to 20). */
export function threadsAccount(account: ThreadsAccount): PublishPlug {
  const token = account.accessToken
  const me = encodeURIComponent(account.userId)
  const ready = (containerId: string, isVideo: boolean) =>
    Effect.gen(function* () {
      for (let i = 0; i < (isVideo ? threadsWait.videoTries : threadsWait.tries); i++) {
        const { status, error_message } = yield* call(get(token, `${containerId}?fields=status,error_message`), Status)
        if (!status || status === 'FINISHED') return
        if (status === 'ERROR' || status === 'EXPIRED')
          return yield* Effect.fail(
            problem(
              `Threads couldn’t use this ${isVideo ? 'video' : 'photo'}${error_message ? `: ${error_message}` : '.'}`,
            ),
          )
        yield* Effect.sleep(threadsWait.between)
      }
      return yield* Effect.fail(
        problem('Threads is still working on this post. Try again in a few minutes.', { retryable: true }),
      )
    })
  const publishContainer = (fields: Record<string, string>, isVideo: boolean) =>
    Effect.gen(function* () {
      const { id } = yield* beforePosting(call(post(token, `${me}/threads`, fields), Id))
      yield* beforePosting(ready(id, isVideo))
      return (yield* call(post(token, `${me}/threads_publish`, { creation_id: id }), Id)).id
    })
  const item = (photo: PostPhoto, carousel: boolean) =>
    call(
      post(token, `${me}/threads`, {
        media_type: 'IMAGE',
        image_url: photo.url as string,
        ...(carousel ? { is_carousel_item: 'true' } : {}),
        ...(photo.alt ? { alt_text: photo.alt.slice(0, 1000) } : {}),
      }),
      Id,
    )
  const metric = (data: (typeof Metrics.Type)['data'], name: string) => {
    const m = data.find((d) => d.name === name)
    return m?.total_value?.value ?? m?.values?.[0]?.value ?? 0
  }
  return {
    channel: 'threads',
    publish: ({ caption, photos, video }) =>
      runPublish(
        Effect.gen(function* () {
          if ((video && !video.url) || photos.some((p) => !p.url))
            return yield* Effect.fail(
              problem(
                'Threads fetches photos and videos from your app’s public address, and this app isn’t on one yet.',
              ),
            )
          let id: string
          if (video)
            id = yield* publishContainer({ media_type: 'VIDEO', video_url: video.url as string, text: caption }, true)
          else if (!photos.length) id = yield* publishContainer({ media_type: 'TEXT', text: caption }, false)
          else if (photos.length === 1) {
            const one = photos[0] as PostPhoto
            id = yield* publishContainer(
              {
                media_type: 'IMAGE',
                image_url: one.url as string,
                text: caption,
                ...(one.alt ? { alt_text: one.alt.slice(0, 1000) } : {}),
              },
              false,
            )
          } else {
            const children: string[] = []
            for (const photo of photos) {
              const { id: child } = yield* beforePosting(item(photo, true))
              yield* beforePosting(ready(child, false))
              children.push(child)
            }
            id = yield* publishContainer({ media_type: 'CAROUSEL', children: children.join(','), text: caption }, false)
          }
          const link = yield* call(get(token, `${id}?fields=permalink`), Permalink).pipe(
            Effect.orElseSucceed(() => null),
          )
          return { externalId: id, url: link?.permalink ?? `https://www.threads.net/@${account.username}` }
        }),
      ),
    comment: (externalId, message) =>
      runPublish(
        publishContainer({ media_type: 'TEXT', text: message, reply_to_id: externalId }, false).pipe(Effect.asVoid),
      ),
    stats: (externalId) =>
      runPublish(
        call(
          get(token, `${encodeURIComponent(externalId)}/insights?metric=views,likes,replies,reposts,quotes`),
          Metrics,
        ).pipe(
          Effect.map(({ data }) => ({
            likes: metric(data, 'likes'),
            comments: metric(data, 'replies'),
            views: metric(data, 'views'),
            shares: metric(data, 'reposts') + metric(data, 'quotes'),
          })),
        ),
      ),
    followers: () =>
      runPublish(
        call(get(token, `${me}/threads_insights?metric=followers_count`), Metrics).pipe(
          Effect.map(({ data }) => metric(data, 'followers_count')),
        ),
      ),
  }
}
