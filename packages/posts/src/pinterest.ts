import { decodeBody, problem, send, statusProblem } from '@harbor/http'
import { Effect, Schema } from 'effect'
import { HttpClientRequest } from 'effect/http'
import { beforePosting, type PostPhoto, type PublishPlug, runPublish } from './index.ts'

/**
 * Pinning to one board of the shop's Pinterest account with its app's ID and secret (Pinterest API v5: a 30-day
 * client-credentials token minted for each call, then POST /v5/pins with the photos' bytes, so no public address is
 * needed). Photos only: Pinterest's video upload takes a signed-in user's token, which pasted keys can't give. Pins
 * from an app still on Pinterest's Trial access are seen only by the shop until Pinterest grants Standard access.
 */

export type PinterestKeys = { appId: string; appSecret: string }

const BASE = 'https://api.pinterest.com/v5'
const SCOPES = 'boards:read,boards:write,pins:read,pins:write,user_accounts:read'

const PinterestError = Schema.Struct({ message: Schema.optional(Schema.String) })
const Token = Schema.Struct({ access_token: Schema.String })
const Account = Schema.Struct({
  username: Schema.String,
  business_name: Schema.optional(Schema.NullOr(Schema.String)),
  follower_count: Schema.optional(Schema.Number),
})
const Boards = Schema.Struct({ items: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String })) })
const Pin = Schema.Struct({ id: Schema.String })
const Analytics = Schema.Record(
  Schema.String,
  Schema.Struct({ lifetime_metrics: Schema.optional(Schema.Record(Schema.String, Schema.Number)) }),
)

const call = <S extends Schema.Top>(request: HttpClientRequest.HttpClientRequest, schema: S) =>
  Effect.gen(function* () {
    const res = yield* send(request, { name: 'Pinterest', timeout: '60 seconds' })
    if (res.status >= 400) {
      const reply = yield* decodeBody(res, PinterestError, '').pipe(Effect.orElseSucceed(() => null))
      return yield* statusProblem(res.status, `Pinterest: ${reply?.message ?? `request failed (${res.status})`}`)
    }
    return yield* decodeBody(res, schema, 'Pinterest answered in a way we didn’t expect.')
  })

/** A token for the app's own account; the app's owner needs two-step sign-in on in Pinterest. */
const token = (keys: PinterestKeys) =>
  call(
    HttpClientRequest.post(`${BASE}/oauth/token`).pipe(
      HttpClientRequest.basicAuth(keys.appId, keys.appSecret),
      HttpClientRequest.bodyUrlParams({ grant_type: 'client_credentials', scope: SCOPES }),
    ),
    Token,
  ).pipe(Effect.map((t) => t.access_token))

const authed = (keys: PinterestKeys) =>
  Effect.map(token(keys), (t) => ({
    get: (path: string) => HttpClientRequest.get(`${BASE}/${path}`).pipe(HttpClientRequest.bearerToken(t)),
    json: (path: string, body: unknown) =>
      HttpClientRequest.post(`${BASE}/${path}`).pipe(
        HttpClientRequest.bearerToken(t),
        HttpClientRequest.bodyJsonUnsafe(body),
      ),
  }))

/** The account and its boards: checks the keys before they're saved, and gives the boards to pick from. */
export const pinterestProfile = (keys: PinterestKeys) =>
  runPublish(
    Effect.gen(function* () {
      const p = yield* authed(keys)
      const account = yield* call(p.get('user_account'), Account)
      const boards = yield* call(p.get('boards?page_size=100'), Boards)
      return { ...account, boards: boards.items }
    }),
  )

const base64 = (photo: PostPhoto) => Buffer.from(photo.bytes).toString('base64')
const contentType = (photo: PostPhoto) => (photo.type === 'image/png' ? 'image/png' : 'image/jpeg')

/** The first line is the pin's title (100 characters at most), the rest its description (800). */
export function pinWords(caption: string) {
  const [first = '', ...rest] = caption.trim().split('\n')
  const title = first.length > 100 ? `${first.slice(0, 99).trimEnd()}…` : first
  const description = (first.length > 100 ? caption : rest.join('\n')).trim().slice(0, 800)
  return { title, description }
}

export function pinterestBoard(keys: PinterestKeys & { boardId: string; username: string }): PublishPlug {
  return {
    channel: 'pinterest',
    publish: ({ caption, photos, video }) =>
      runPublish(
        Effect.gen(function* () {
          if (video) return yield* Effect.fail(problem('Pinterest takes photos here, not videos.'))
          if (!photos.length) return yield* Effect.fail(problem('Pinterest needs a photo.'))
          const p = yield* beforePosting(authed(keys))
          const one = photos[0] as PostPhoto
          const media_source =
            photos.length === 1
              ? { source_type: 'image_base64', content_type: contentType(one), data: base64(one) }
              : {
                  source_type: 'multiple_image_base64',
                  items: photos.slice(0, 5).map((photo) => ({ content_type: contentType(photo), data: base64(photo) })),
                }
          const { id } = yield* call(
            p.json('pins', {
              board_id: keys.boardId,
              ...pinWords(caption),
              ...(one.alt ? { alt_text: one.alt.slice(0, 500) } : {}),
              media_source,
            }),
            Pin,
          )
          return { externalId: id, url: `https://www.pinterest.com/pin/${id}/` }
        }),
      ),
    stats: (externalId) =>
      runPublish(
        Effect.gen(function* () {
          const p = yield* authed(keys)
          const day = (d: Date) => d.toISOString().slice(0, 10)
          const now = new Date()
          const from = new Date(now.getTime() - 89 * 86_400_000)
          const metrics = 'IMPRESSION,SAVE,TOTAL_COMMENTS,TOTAL_REACTIONS'
          const r = yield* call(
            p.get(
              `pins/${encodeURIComponent(externalId)}/analytics?start_date=${day(from)}&end_date=${day(now)}&metric_types=${metrics}`,
            ),
            Analytics,
          )
          const m = r.all?.lifetime_metrics ?? Object.values(r)[0]?.lifetime_metrics ?? {}
          return {
            likes: m.TOTAL_REACTIONS ?? 0,
            comments: m.TOTAL_COMMENTS ?? 0,
            saves: m.SAVE ?? 0,
            views: m.IMPRESSION ?? 0,
          }
        }),
      ),
    followers: () =>
      runPublish(
        Effect.gen(function* () {
          const p = yield* authed(keys)
          return (yield* call(p.get('user_account'), Account)).follower_count ?? 0
        }),
      ),
  }
}
