import { type CallProblem, decodeBody, fetchLayer, problem, send, statusProblem } from '@harbor/http'
import type { PostChannel, PostStats } from '@harbor/shared'
import { Duration, Effect, ManagedRuntime, Schema } from 'effect'
import { type HttpClient, HttpClientRequest } from 'effect/http'

/**
 * Publishing to the shop's own Facebook Page and Instagram account through Meta's Graph API, with the token the shop
 * saved for that channel, and to its Telegram channels through the shop's bot. A publish is sent once: a failed one
 * is never resent on its own, since a second try can be a second post. Calls follow Meta's docs: Pages API posts and
 * photos (multi-photo posts via attached_media), and Instagram content publishing (a container per photo, a carousel
 * container, then media_publish), with a first comment through each one's comments edge; and the Telegram Bot API
 * (sendMessage, sendPhoto, sendMediaGroup).
 */
export class PublishError extends Error {
  /** Nothing was posted (it failed before the publishing call, or the app said slow down), and it may pass later. */
  readonly again: boolean
  constructor(message: string, again = false) {
    super(message)
    this.again = again
  }
}

/**
 * A step before anything is posted (Instagram's containers, Facebook's unpublished photos): failing here posted
 * nothing, so the post may be tried again later without a second post.
 */
export const beforePosting = <A, R>(step: Effect.Effect<A, CallProblem, R>) =>
  step.pipe(Effect.mapError((p) => problem(p.message, { status: p.status, retryable: p.retryable, notRun: true })))

/** A photo to post: its bytes for Facebook (uploaded straight), its public address for Instagram (Meta fetches it). */
/** A photo to post; alt is its description for people who can't see it, sent where the app takes one. */
export type PostPhoto = { bytes: Uint8Array; type: string; url?: string; alt?: string }
export type Published = { externalId: string; url?: string }

/** Instagram's alt text on an image container (1,000 characters at most). */
const altOf = (photo: PostPhoto | undefined): { alt_text?: string } =>
  photo?.alt ? { alt_text: photo.alt.slice(0, 1000) } : {}

export interface PublishPlug {
  channel: PostChannel
  /** Photos, or one video (an MP4 with its public address) in their place. */
  publish(post: { caption: string; photos: PostPhoto[]; video?: PostPhoto }): Promise<Published>
  /** The shop's own comment under a post it published; absent where the app has none (Telegram channels). */
  comment?(externalId: string, message: string): Promise<void>
  /** Likes, comments and the like; absent where the app doesn't give them (Telegram gives bots no view counts). */
  stats?(externalId: string): Promise<PostStats>
  /** The account's followers (a Telegram channel's subscribers) now, saved once a day for Insights. */
  followers(): Promise<number>
}

const MetaError = Schema.Struct({
  error: Schema.optional(
    Schema.Struct({ message: Schema.optional(Schema.String), error_user_msg: Schema.optional(Schema.String) }),
  ),
})
const Id = Schema.Struct({ id: Schema.String })
const PhotoId = Schema.Struct({ id: Schema.String, post_id: Schema.optional(Schema.String) })
const Count = Schema.Struct({ summary: Schema.Struct({ total_count: Schema.Number }) })

/** One Graph call: a time limit, the answer checked, and Meta's own words when it refuses. */
const call = <S extends Schema.Top>(name: string, request: HttpClientRequest.HttpClientRequest, schema: S) =>
  Effect.gen(function* () {
    const res = yield* send(request, { name, timeout: '60 seconds' })
    if (res.status >= 400) {
      const reply = yield* decodeBody(res, MetaError, '').pipe(Effect.orElseSucceed(() => null))
      const reason = reply?.error?.error_user_msg || reply?.error?.message
      return yield* statusProblem(res.status, `${name}: ${reason ?? `request failed (${res.status})`}`)
    }
    return yield* decodeBody(res, schema, `${name} answered in a way we didn’t expect.`)
  })

const runtime = ManagedRuntime.make(fetchLayer())

export const runPublish = <A>(effect: Effect.Effect<A, CallProblem, HttpClient.HttpClient>) =>
  runtime.runPromise(effect.pipe(Effect.mapError((p) => new PublishError(p.message, p.retryable && p.notRun))))

type Account = { accountId: string; accessToken: string; graphVersion: string }

const graph = (account: Account) => {
  const base = `https://graph.facebook.com/${account.graphVersion}`
  const authed = (request: HttpClientRequest.HttpClientRequest) =>
    request.pipe(HttpClientRequest.bearerToken(account.accessToken))
  return {
    get: (path: string) => authed(HttpClientRequest.get(`${base}/${path}`)),
    post: (path: string, params: Record<string, string>) =>
      authed(HttpClientRequest.post(`${base}/${path}`).pipe(HttpClientRequest.bodyUrlParams(params))),
    upload: (path: string, form: FormData) =>
      authed(HttpClientRequest.post(`${base}/${path}`).pipe(HttpClientRequest.bodyFormData(form))),
  }
}

// --- Facebook Page ----------------------------------------------------------------------------------------------

/** Posts on the Page: words alone on its feed, one photo with its caption, or several photos as one post. */
export function facebookPage(account: Account): PublishPlug {
  const g = graph(account)
  const page = encodeURIComponent(account.accountId)
  const photoForm = (photo: PostPhoto, fields: Record<string, string>) => {
    const form = new FormData()
    for (const [k, v] of Object.entries(fields)) form.set(k, v)
    if (photo.alt) form.set('alt_text_custom', photo.alt)
    form.set('source', new Blob([Uint8Array.from(photo.bytes)], { type: photo.type }), 'photo')
    return form
  }
  const link = (postId: string) =>
    call(
      'Facebook',
      g.get(`${postId}?fields=permalink_url`),
      Schema.Struct({ permalink_url: Schema.optional(Schema.String) }),
    ).pipe(
      Effect.map((r) => r.permalink_url),
      Effect.orElseSucceed(() => undefined),
    )
  return {
    channel: 'facebook',
    followers: () =>
      runPublish(
        call(
          'Facebook',
          g.get(`${page}?fields=followers_count`),
          Schema.Struct({ followers_count: Schema.optional(Schema.Number) }),
        ).pipe(Effect.map((r) => r.followers_count ?? 0)),
      ),
    publish: ({ caption, photos, video }) =>
      runPublish(
        Effect.gen(function* () {
          let postId: string
          if (video) {
            // A Page video: the file itself, with the words as its description.
            const form = new FormData()
            form.set('description', caption)
            form.set('source', new Blob([Uint8Array.from(video.bytes)], { type: video.type }), 'video.mp4')
            postId = (yield* call('Facebook', g.upload(`${page}/videos`, form), Id)).id
          } else if (!photos.length) {
            postId = (yield* call('Facebook', g.post(`${page}/feed`, { message: caption }), Id)).id
          } else if (photos.length === 1) {
            const photo = photos[0] as PostPhoto
            const r = yield* call('Facebook', g.upload(`${page}/photos`, photoForm(photo, { caption })), PhotoId)
            postId = r.post_id ?? r.id
          } else {
            const ids: string[] = []
            for (const photo of photos) {
              ids.push(
                (yield* beforePosting(
                  call('Facebook', g.upload(`${page}/photos`, photoForm(photo, { published: 'false' })), PhotoId),
                )).id,
              )
            }
            const params: Record<string, string> = { message: caption }
            ids.forEach((id, i) => {
              params[`attached_media[${i}]`] = JSON.stringify({ media_fbid: id })
            })
            postId = (yield* call('Facebook', g.post(`${page}/feed`, params), Id)).id
          }
          return { externalId: postId, url: yield* link(postId) }
        }),
      ),
    comment: (postId, message) =>
      runPublish(
        call('Facebook', g.post(`${encodeURIComponent(postId)}/comments`, { message }), Id).pipe(Effect.asVoid),
      ),
    stats: (postId) =>
      runPublish(
        call(
          'Facebook',
          g.get(
            `${encodeURIComponent(postId)}?fields=reactions.summary(total_count).limit(0),comments.summary(total_count).limit(0),shares`,
          ),
          Schema.Struct({
            reactions: Schema.optional(Count),
            comments: Schema.optional(Count),
            shares: Schema.optional(Schema.Struct({ count: Schema.Number })),
          }),
        ).pipe(
          Effect.map((r) => ({
            likes: r.reactions?.summary.total_count ?? 0,
            comments: r.comments?.summary.total_count ?? 0,
            shares: r.shares?.count ?? 0,
          })),
        ),
      ),
  }
}

// --- Instagram --------------------------------------------------------------------------------------------------

/** How long to wait between checks that Instagram has a container ready; zero in the checks. */
export const instagramWait = { between: Duration.seconds(5), tries: 6, videoTries: 36 }

const Status = Schema.Struct({ status_code: Schema.optional(Schema.String) })

/**
 * Posts on the Instagram account: a container per photo (Meta fetches each photo from its public address), a
 * carousel container for several, a wait until Instagram has it ready, then media_publish.
 */
export function instagramAccount(account: Account): PublishPlug {
  const g = graph(account)
  const ig = encodeURIComponent(account.accountId)
  // A Reel takes Instagram longer to get ready than a photo (up to about three minutes here).
  const ready = (containerId: string, isVideo = false) =>
    Effect.gen(function* () {
      for (let i = 0; i < (isVideo ? instagramWait.videoTries : instagramWait.tries); i++) {
        const { status_code } = yield* call('Instagram', g.get(`${containerId}?fields=status_code`), Status)
        if (!status_code || status_code === 'FINISHED') return
        if (status_code === 'ERROR' || status_code === 'EXPIRED')
          return yield* Effect.fail(
            problem(
              isVideo
                ? 'Instagram couldn’t use this video. Try an MP4 in portrait (9:16), 3 to 90 seconds.'
                : 'Instagram couldn’t use this photo. Try a JPEG between 4:5 and 1.91:1.',
            ),
          )
        yield* Effect.sleep(instagramWait.between)
      }
      return yield* Effect.fail(
        problem('Instagram is still working on this post. Try again in a few minutes.', { retryable: true }),
      )
    })
  return {
    channel: 'instagram',
    publish: ({ caption, photos, video }) =>
      runPublish(
        Effect.gen(function* () {
          if (video && !video.url)
            return yield* Effect.fail(
              problem('Instagram fetches videos from your app’s public address, and this app isn’t on one yet.'),
            )
          if (!photos.length && !video) return yield* Effect.fail(problem('Instagram needs a photo or a video.'))
          if (photos.some((p) => !p.url))
            return yield* Effect.fail(
              problem('Instagram fetches photos from your app’s public address, and this app isn’t on one yet.'),
            )
          const container = Effect.gen(function* () {
            if (video)
              return (yield* call(
                'Instagram',
                g.post(`${ig}/media`, {
                  media_type: 'REELS',
                  video_url: video.url as string,
                  caption,
                  share_to_feed: 'true',
                }),
                Id,
              )).id
            if (photos.length === 1)
              return (yield* call(
                'Instagram',
                g.post(`${ig}/media`, { image_url: photos[0]?.url as string, caption, ...altOf(photos[0]) }),
                Id,
              )).id
            const children: string[] = []
            for (const photo of photos) {
              children.push(
                (yield* call(
                  'Instagram',
                  g.post(`${ig}/media`, { image_url: photo.url as string, is_carousel_item: 'true', ...altOf(photo) }),
                  Id,
                )).id,
              )
            }
            for (const child of children) yield* ready(child)
            return (yield* call(
              'Instagram',
              g.post(`${ig}/media`, { media_type: 'CAROUSEL', children: children.join(','), caption }),
              Id,
            )).id
          })
          const containerId = yield* beforePosting(container)
          yield* beforePosting(ready(containerId, Boolean(video)))
          const { id } = yield* call('Instagram', g.post(`${ig}/media_publish`, { creation_id: containerId }), Id)
          const url = yield* call(
            'Instagram',
            g.get(`${id}?fields=permalink`),
            Schema.Struct({ permalink: Schema.optional(Schema.String) }),
          ).pipe(
            Effect.map((r) => r.permalink),
            Effect.orElseSucceed(() => undefined),
          )
          return { externalId: id, url }
        }),
      ),
    followers: () =>
      runPublish(
        call(
          'Instagram',
          g.get(`${ig}?fields=followers_count`),
          Schema.Struct({ followers_count: Schema.optional(Schema.Number) }),
        ).pipe(Effect.map((r) => r.followers_count ?? 0)),
      ),
    // Likes and comments from the media's fields; reach, views, saves and shares from its insights, which need the
    // insights permission and can lag a day: without them the counts still come back.
    comment: (mediaId, message) =>
      runPublish(
        call('Instagram', g.post(`${encodeURIComponent(mediaId)}/comments`, { message }), Id).pipe(Effect.asVoid),
      ),
    stats: (mediaId) =>
      runPublish(
        Effect.gen(function* () {
          const id = encodeURIComponent(mediaId)
          const counts = yield* call(
            'Instagram',
            g.get(`${id}?fields=like_count,comments_count`),
            Schema.Struct({
              like_count: Schema.optional(Schema.Number),
              comments_count: Schema.optional(Schema.Number),
            }),
          )
          const insights = yield* call(
            'Instagram',
            g.get(`${id}/insights?metric=reach,views,saved,shares`),
            Schema.Struct({
              data: Schema.Array(
                Schema.Struct({ name: Schema.String, values: Schema.Array(Schema.Struct({ value: Schema.Number })) }),
              ),
            }),
          ).pipe(Effect.orElseSucceed(() => ({ data: [] })))
          const metric = (name: string) => insights.data.find((m) => m.name === name)?.values[0]?.value
          return {
            likes: counts.like_count ?? 0,
            comments: counts.comments_count ?? 0,
            reach: metric('reach'),
            views: metric('views'),
            saves: metric('saved'),
            shares: metric('shares'),
          }
        }),
      ),
  }
}

// --- Telegram channel ---------------------------------------------------------------------------------------------

const TelegramReply = Schema.Struct({ ok: Schema.Boolean, description: Schema.optional(Schema.String) })
const Sent = Schema.Struct({ result: Schema.Struct({ message_id: Schema.Number }) })
const SentAlbum = Schema.Struct({ result: Schema.Array(Schema.Struct({ message_id: Schema.Number })) })

/** The channel a post goes to, through the shop's bot (an admin there). */
export type TelegramChannelAccount = { apiUrl: string; token: string; chatId: string; username: string | null }

/**
 * Posts in a Telegram channel: words alone as a message, one photo with its caption, or several photos as an album
 * (the caption on the first). Public channels get a link to the post.
 */
export function telegramChannel(account: TelegramChannelAccount): PublishPlug {
  const url = (method: string) => `${account.apiUrl.replace(/\/$/, '')}/bot${account.token}/${method}`
  const telegramCall = <S extends Schema.Top>(method: string, form: FormData, schema: S) =>
    Effect.gen(function* () {
      const res = yield* send(HttpClientRequest.post(url(method)).pipe(HttpClientRequest.bodyFormData(form)), {
        name: 'Telegram',
        timeout: '60 seconds',
      })
      if (res.status >= 400) {
        const reply = yield* decodeBody(res, TelegramReply, '').pipe(Effect.orElseSucceed(() => null))
        return yield* statusProblem(res.status, `Telegram: ${reply?.description ?? `request failed (${res.status})`}`)
      }
      return yield* decodeBody(res, schema, 'Telegram answered in a way we didn’t expect.')
    })
  const form = (fields: Record<string, string>) => {
    const f = new FormData()
    f.set('chat_id', account.chatId)
    for (const [k, v] of Object.entries(fields)) f.set(k, v)
    return f
  }
  const blob = (photo: PostPhoto) => new Blob([Uint8Array.from(photo.bytes)], { type: photo.type })
  return {
    channel: 'telegram',
    followers: () =>
      runPublish(
        telegramCall('getChatMemberCount', form({}), Schema.Struct({ result: Schema.Number })).pipe(
          Effect.map((r) => r.result),
        ),
      ),
    publish: ({ caption, photos, video }) =>
      runPublish(
        Effect.gen(function* () {
          let messageId: number
          if (video) {
            const f = form(caption ? { caption } : {})
            f.set('video', blob(video), 'video.mp4')
            messageId = (yield* telegramCall('sendVideo', f, Sent)).result.message_id
          } else if (!photos.length) {
            messageId = (yield* telegramCall('sendMessage', form({ text: caption }), Sent)).result.message_id
          } else if (photos.length === 1) {
            const f = form(caption ? { caption } : {})
            f.set('photo', blob(photos[0] as PostPhoto), 'photo')
            messageId = (yield* telegramCall('sendPhoto', f, Sent)).result.message_id
          } else {
            const media = photos.map((_, i) => ({
              type: 'photo',
              media: `attach://p${i}`,
              ...(i === 0 && caption ? { caption } : {}),
            }))
            const f = form({ media: JSON.stringify(media) })
            photos.forEach((photo, i) => {
              f.set(`p${i}`, blob(photo), `p${i}`)
            })
            const [first] = (yield* telegramCall('sendMediaGroup', f, SentAlbum)).result
            if (!first) return yield* Effect.fail(problem('Telegram didn’t post the photos.'))
            messageId = first.message_id
          }
          return {
            externalId: String(messageId),
            url: account.username ? `https://t.me/${account.username}/${messageId}` : undefined,
          }
        }),
      ),
  }
}
