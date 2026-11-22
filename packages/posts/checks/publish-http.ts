import { log } from '@omni/log'

/**
 * Checks posting against a fake Meta and a fake Telegram, no real Page, Instagram account or channel needed: each kind of post is sent the way
 * Meta's docs say (words, one photo, several photos; an Instagram photo, a carousel), Meta's refusals come through
 * in its words, results read as likes and comments, a Telegram channel gets words, a photo or an album through the
 * bot, and the apps' rules and the price check catch what they should.
 *
 *   pnpm --filter @omni/posts check:http
 */
type Reply = { status?: number; body?: unknown }
let replies: Reply[] = []
const calls: { url: string; method: string; headers: Headers; body: string; form?: FormData }[] = []

// Set before the plugs load: their HTTP client takes `fetch` when it's created.
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const request = new Request(input, init)
  const multipart = request.headers.get('content-type')?.startsWith('multipart/')
  const form = multipart ? await request.clone().formData() : undefined
  calls.push({
    url: request.url,
    method: request.method,
    headers: request.headers,
    body: multipart ? '' : await request.text(),
    form,
  })
  const reply = replies[Math.min(calls.length - 1, replies.length - 1)] ?? {}
  return new Response(JSON.stringify(reply.body ?? {}), {
    status: reply.status ?? 200,
    headers: { 'content-type': 'application/json' },
  })
}) as typeof fetch

const { Duration } = await import('effect')
const { facebookPage, instagramAccount, instagramWait, PublishError, telegramChannel } = await import('../src/index.ts')
const { postProblems, wrongCaptionPrices, captionPrices } = await import('@omni/shared')
instagramWait.between = Duration.millis(0)

const given = (...next: Reply[]) => {
  replies = next
  calls.length = 0
}
let passed = 0
let total = 0
const check = (name: string, ok: boolean, detail = '') => {
  total++
  if (ok) passed++
  log.info(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}
const outcome = <T>(p: Promise<T>) =>
  p.then(
    (value) => ({ value, error: null as Error | null }),
    (error: Error) => ({ value: null, error }),
  )
const params = (i: number) => new URLSearchParams(calls[i]?.body ?? '')
const path = (i: number) => new URL(calls[i]?.url ?? 'http://x').pathname

const account = { accountId: '1001', accessToken: 'tok', graphVersion: 'v23.0' }
const photo = (n: number) => ({
  bytes: new Uint8Array([0xff, 0xd8, 0xff, n]),
  type: 'image/jpeg',
  url: `https://shop.example.com/uploads/p${n}.jpg`,
})

const clip = {
  bytes: new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70]),
  type: 'video/mp4',
  url: 'https://shop.example.com/uploads/v1.mp4',
}
log.info('# Posting checks\n')

log.info('## Facebook Page')
const fb = facebookPage(account)
given({ body: { id: '1001_77' } }, { body: { permalink_url: 'https://www.facebook.com/1001/posts/77' } })
let r = await outcome(fb.publish({ caption: 'New kurtas are in', photos: [] }))
check(
  'words alone go on the Page feed as message',
  path(0) === '/v23.0/1001/feed' && params(0).get('message') === 'New kurtas are in',
)
check('with the Page token', calls[0]?.headers.get('authorization') === 'Bearer tok')
check(
  'the post id and link come back',
  r.value?.externalId === '1001_77' && r.value?.url === 'https://www.facebook.com/1001/posts/77',
)
given({ body: { id: '1001_77_9' } })
r = await outcome(fb.comment?.('1001_77', '#kurta #newin') ?? Promise.resolve())
check(
  'a first comment goes on the post’s comments edge as message',
  !r.error &&
    calls[0]?.method === 'POST' &&
    path(0) === '/v23.0/1001_77/comments' &&
    params(0).get('message') === '#kurta #newin',
  `${path(0)} ${calls[0]?.body}`,
)
given({ status: 400, body: { error: { message: 'Comments are off' } } })
r = await outcome(fb.comment?.('1001_77', 'hi') ?? Promise.resolve())
check(
  'a refused comment comes back in Meta’s words',
  r.error?.message.includes('Comments are off') === true,
  r.error?.message,
)

given({ body: { id: '501', post_id: '1001_78' } }, { body: {} })
r = await outcome(fb.publish({ caption: 'Blue set', photos: [photo(1)] }))
check(
  'one photo is uploaded to /photos with its caption',
  path(0) === '/v23.0/1001/photos' &&
    calls[0]?.form?.get('caption') === 'Blue set' &&
    calls[0]?.form?.get('source') instanceof Blob,
)
check('a photo post gives its post id, not the photo id', r.value?.externalId === '1001_78')
check('no alt text is sent when the photo has none', !calls[0]?.form?.has('alt_text_custom'))

given({ body: { id: '502', post_id: '1001_80' } }, { body: {} })
await outcome(fb.publish({ caption: 'Blue set', photos: [{ ...photo(1), alt: 'Blue cotton kurta set on a hanger.' }] }))
check(
  'a photo’s alt text goes as alt_text_custom',
  calls[0]?.form?.get('alt_text_custom') === 'Blue cotton kurta set on a hanger.',
)

given({ body: { id: '601' } }, { body: { id: '602' } }, { body: { id: '1001_79' } }, { body: {} })
r = await outcome(fb.publish({ caption: 'Two looks', photos: [photo(1), photo(2)] }))
check(
  'several photos are uploaded unpublished first',
  calls[0]?.form?.get('published') === 'false' && calls[1]?.form?.get('published') === 'false',
)
check(
  'then one feed post attaches them all',
  path(2) === '/v23.0/1001/feed' &&
    params(2).get('attached_media[0]') === '{"media_fbid":"601"}' &&
    params(2).get('attached_media[1]') === '{"media_fbid":"602"}' &&
    params(2).get('message') === 'Two looks',
)

given({ status: 400, body: { error: { message: '(#200) requires pages_manage_posts' } } })
r = await outcome(fb.publish({ caption: 'x', photos: [] }))
check(
  "Meta's refusal comes through in its words",
  r.error instanceof PublishError && /pages_manage_posts/.test(r.error.message),
)

given({
  body: {
    reactions: { summary: { total_count: 12 } },
    comments: { summary: { total_count: 3 } },
    shares: { count: 2 },
  },
})
const fbStats = await fb.stats('1001_77')
check(
  'results read as likes, comments and shares',
  fbStats.likes === 12 && fbStats.comments === 3 && fbStats.shares === 2,
)

given({ body: { id: 'v55' } }, { body: { permalink_url: 'https://www.facebook.com/1001/videos/55' } })
r = await outcome(fb.publish({ caption: 'Draping in 30 seconds', photos: [], video: clip }))
check(
  'a video goes to the Page’s videos, the words as its description',
  path(0) === '/v23.0/1001/videos' &&
    calls[0]?.form?.get('description') === 'Draping in 30 seconds' &&
    calls[0]?.form?.get('source') instanceof Blob,
  path(0),
)
check('...and its id comes back', r.value?.externalId === 'v55', JSON.stringify(r.value))

log.info('\n## Instagram')
const ig = instagramAccount(account)
given(
  { body: { id: 'c1' } },
  { body: { status_code: 'FINISHED' } },
  { body: { id: 'm1' } },
  { body: { permalink: 'https://www.instagram.com/p/abc/' } },
)
r = await outcome(ig.publish({ caption: 'Dashain drop #kurta', photos: [photo(1)] }))
check(
  'one photo: a container with image_url and caption',
  path(0) === '/v23.0/1001/media' &&
    params(0).get('image_url') === photo(1).url &&
    params(0).get('caption') === 'Dashain drop #kurta',
)
check('waits until the container is ready', calls[1]?.url.includes('/c1?fields=status_code') === true)
check('no alt text when the photo has none', !params(0).has('alt_text'))

given(
  { body: { id: 'c1' } },
  { body: { status_code: 'FINISHED' } },
  { body: { id: 'm1' } },
  { body: { permalink: 'https://www.instagram.com/p/abc/' } },
)
await outcome(ig.publish({ caption: 'x', photos: [{ ...photo(1), alt: 'Maroon kurta set.' }] }))
check('a photo’s alt text goes on its container as alt_text', params(0).get('alt_text') === 'Maroon kurta set.')
check(
  'then media_publish with the container',
  path(2) === '/v23.0/1001/media_publish' && params(2).get('creation_id') === 'c1',
)
check(
  'the post and its permalink come back',
  r.value?.externalId === 'm1' && r.value?.url === 'https://www.instagram.com/p/abc/',
)
given(
  { body: { id: 'r1' } },
  { body: { status_code: 'IN_PROGRESS' } },
  { body: { status_code: 'FINISHED' } },
  { body: { id: 'm9' } },
  { body: { permalink: 'https://www.instagram.com/reel/xyz/' } },
)
r = await outcome(ig.publish({ caption: 'Draping', photos: [], video: clip }))
check(
  'a video goes as a Reel from its public address, shared to the feed',
  params(0).get('media_type') === 'REELS' &&
    params(0).get('video_url') === clip.url &&
    params(0).get('share_to_feed') === 'true' &&
    params(0).get('caption') === 'Draping',
  calls[0]?.body,
)
check(
  'it waits until Instagram has the Reel ready, then publishes it',
  path(3) === '/v23.0/1001/media_publish' && params(3).get('creation_id') === 'r1' && r.value?.externalId === 'm9',
  JSON.stringify(r.value),
)
given({ body: { id: 'r2' } }, { body: { status_code: 'ERROR' } })
r = await outcome(ig.publish({ caption: 'x', photos: [], video: clip }))
check(
  'a video Instagram can’t use says what it takes',
  /MP4 in portrait/.test(r.error?.message ?? ''),
  r.error?.message,
)
r = await outcome(ig.publish({ caption: 'x', photos: [], video: { ...clip, url: undefined } }))
check('without a public address it says so before posting', /public address/.test(r.error?.message ?? ''))

given({ body: { id: 'cm1' } })
r = await outcome(ig.comment?.('m1', '#kurta') ?? Promise.resolve())
check(
  'a first comment goes on the media’s comments edge',
  !r.error && path(0) === '/v23.0/m1/comments' && params(0).get('message') === '#kurta',
  `${path(0)} ${calls[0]?.body}`,
)

given(
  { body: { id: 'k1' } },
  { body: { id: 'k2' } },
  { body: { status_code: 'FINISHED' } },
  { body: { status_code: 'FINISHED' } },
  { body: { id: 'car' } },
  { body: { status_code: 'FINISHED' } },
  { body: { id: 'm2' } },
  { body: {} },
)
r = await outcome(ig.publish({ caption: 'Two looks', photos: [{ ...photo(1), alt: 'First look.' }, photo(2)] }))
check(
  'each carousel photo carries its own alt text',
  params(0).get('alt_text') === 'First look.' && !params(1).has('alt_text'),
)
check(
  'carousel photos are marked is_carousel_item, without a caption',
  params(0).get('is_carousel_item') === 'true' && !params(0).has('caption'),
)
check(
  'the carousel container lists them as children, with the caption',
  params(4).get('media_type') === 'CAROUSEL' &&
    params(4).get('children') === 'k1,k2' &&
    params(4).get('caption') === 'Two looks',
)
check('and the carousel is what gets published', params(6).get('creation_id') === 'car' && r.value?.externalId === 'm2')

given({ body: { id: 'c1' } }, { body: { status_code: 'ERROR' } })
r = await outcome(ig.publish({ caption: 'x', photos: [photo(1)] }))
check('a photo Instagram can’t use fails, before publishing', r.error instanceof PublishError && calls.length === 2)

given({ status: 500, body: { error: { message: 'Busy' } } })
r = await outcome(ig.publish({ caption: 'x', photos: [photo(1)] }))
check(
  'Instagram busy while preparing: nothing was posted, so it may go again',
  r.error instanceof PublishError && (r.error as InstanceType<typeof PublishError>).again,
)

given(
  { body: { id: 'c1' } },
  { body: { status_code: 'FINISHED' } },
  { status: 500, body: { error: { message: 'Busy' } } },
)
r = await outcome(ig.publish({ caption: 'x', photos: [photo(1)] }))
check(
  'Instagram failing at publishing may have posted, so it never goes again on its own',
  r.error instanceof PublishError && !(r.error as InstanceType<typeof PublishError>).again,
)

given({ body: {} })
r = await outcome(ig.publish({ caption: 'x', photos: [{ ...photo(1), url: undefined }] }))
check('no public address: nothing is sent', r.error instanceof PublishError && calls.length === 0)

given(
  { body: { like_count: 40, comments_count: 5 } },
  {
    body: {
      data: [
        { name: 'reach', values: [{ value: 900 }] },
        { name: 'views', values: [{ value: 1500 }] },
        { name: 'saved', values: [{ value: 7 }] },
        { name: 'shares', values: [{ value: 1 }] },
      ],
    },
  },
)
const igStats = await ig.stats('m1')
check(
  'results read as likes and comments, with reach, views, saves and shares from insights',
  igStats.likes === 40 &&
    igStats.comments === 5 &&
    igStats.reach === 900 &&
    igStats.views === 1500 &&
    igStats.saves === 7 &&
    igStats.shares === 1 &&
    path(1).endsWith('/m1/insights'),
)
given({ body: { like_count: 40, comments_count: 5 } }, { status: 403, body: { error: { message: 'No permission' } } })
const bare = await ig.stats('m1')
check('without the insights permission the counts still come back', bare.likes === 40 && bare.reach === undefined)
given({ body: { followers_count: 3410 } })
check('followers read from the account', (await ig.followers()) === 3410)

log.info('\n## Telegram channel')
const tgAccount = { apiUrl: 'https://tg.example', token: '123:abc', chatId: '-100777', username: 'kurtahouse' }
const tg = telegramChannel(tgAccount)
given({ body: { ok: true, result: { message_id: 41 } } })
r = await outcome(tg.publish({ caption: 'New kurtas are in', photos: [] }))
check(
  'words alone go as a message to the channel, through the bot',
  calls[0]?.url === 'https://tg.example/bot123:abc/sendMessage' &&
    calls[0]?.form?.get('chat_id') === '-100777' &&
    calls[0]?.form?.get('text') === 'New kurtas are in',
)
check(
  'a public channel gets a link to the post',
  r.value?.externalId === '41' && r.value?.url === 'https://t.me/kurtahouse/41',
)

given({ body: { ok: true, result: { message_id: 42 } } })
r = await outcome(tg.publish({ caption: 'Blue set', photos: [photo(1)] }))
check(
  'one photo goes with its caption',
  path(0).endsWith('/sendPhoto') &&
    calls[0]?.form?.get('caption') === 'Blue set' &&
    calls[0]?.form?.get('photo') instanceof Blob,
)

given({ body: { ok: true, result: { message_id: 45 } } })
r = await outcome(tg.publish({ caption: 'Draping', photos: [], video: clip }))
check(
  'a video goes with its caption',
  path(0).endsWith('/sendVideo') &&
    calls[0]?.form?.get('caption') === 'Draping' &&
    calls[0]?.form?.get('video') instanceof Blob,
)

given({ body: { ok: true, result: [{ message_id: 43 }, { message_id: 44 }] } })
r = await outcome(tg.publish({ caption: 'Two looks', photos: [photo(1), photo(2)] }))
const media = JSON.parse(String(calls[0]?.form?.get('media') ?? '[]')) as { media: string; caption?: string }[]
check(
  'several photos go as one album, the caption on the first',
  path(0).endsWith('/sendMediaGroup') &&
    media.length === 2 &&
    media[0]?.media === 'attach://p0' &&
    media[0]?.caption === 'Two looks' &&
    media[1]?.caption === undefined &&
    calls[0]?.form?.get('p1') instanceof Blob,
)
check('an album is known by its first message', r.value?.externalId === '43')

const privateTg = telegramChannel({ ...tgAccount, username: null })
given({ body: { ok: true, result: { message_id: 45 } } })
r = await outcome(privateTg.publish({ caption: 'Hi', photos: [] }))
check('a private channel has no link', r.value?.externalId === '45' && r.value?.url === undefined)

given({ status: 403, body: { ok: false, description: 'Forbidden: bot is not a member of the channel chat' } })
r = await outcome(tg.publish({ caption: 'x', photos: [] }))
check(
  "Telegram's refusal comes through in its words",
  r.error instanceof PublishError && /not a member of the channel/.test(r.error.message),
)
check('Telegram gives no stats', tg.stats === undefined)
given({ body: { ok: true, result: 230 } })
check(
  'a channel’s subscribers are its followers',
  (await tg.followers()) === 230 && path(0).endsWith('/getChatMemberCount'),
)

log.info('\n## Rules and prices')
const ok = { caption: 'Hi', captions: {}, images: ['/uploads/a.jpg'] }
check('a good post has no problems', postProblems(ok, ['instagram', 'facebook']).length === 0)
check(
  'Instagram needs a photo',
  postProblems({ ...ok, images: [] }, ['instagram']).some((p) => /needs a photo/.test(p)),
)
check('Facebook can post words alone', postProblems({ ...ok, images: [] }, ['facebook']).length === 0)
check(
  'a video alone is enough for Instagram',
  postProblems({ ...ok, images: [], video: '/uploads/v1.mp4' }, ['instagram']).length === 0,
)
check(
  'photos and a video together are refused',
  postProblems({ ...ok, video: '/uploads/v1.mp4' }, ['facebook']).includes('Post photos or a video, not both'),
)
check(
  'Instagram takes JPEG only',
  postProblems({ ...ok, images: ['/uploads/a.png'] }, ['instagram']).some((p) => /JPEG/.test(p)),
)
check(
  'Instagram caption over 2,200 characters',
  postProblems({ ...ok, caption: 'x'.repeat(2201) }, ['instagram']).length === 1,
)
check(
  '31 hashtags is too many',
  postProblems({ ...ok, caption: Array.from({ length: 31 }, (_, i) => `#t${i}`).join(' ') }, ['instagram']).length ===
    1,
)
check(
  'Instagram words override the shared caption',
  postProblems({ ...ok, caption: 'x'.repeat(3000), captions: { instagram: 'short' } }, ['instagram']).length === 0,
)
check('no account picked', postProblems(ok, []).includes('Pick where to post'))
check(
  'Telegram: 4,096 characters for words alone',
  postProblems({ ...ok, images: [], caption: 'x'.repeat(4096) }, ['telegram']).length === 0 &&
    postProblems({ ...ok, images: [], caption: 'x'.repeat(4097) }, ['telegram']).length === 1,
)
check(
  'Telegram: 1,024 characters under photos',
  postProblems({ ...ok, caption: 'x'.repeat(1025) }, ['telegram']).some((p) => /1,024 at most/.test(p)),
)
check(
  'prices read from captions',
  JSON.stringify(captionPrices('Now Rs 1,800! Was Rs. 2,200 · $24.99 · 1500 NPR · ₹999 · 3 colours')) ===
    '[1800,2200,24.99,1500,999]',
)
check('a price that matches the catalogue passes', wrongCaptionPrices('Only Rs 1,800', [1800, 2200]).length === 0)
check('a wrong price is caught', JSON.stringify(wrongCaptionPrices('Only Rs 1,500', [1800])) === '[1500]')
check(
  'sizes and counts aren’t prices',
  wrongCaptionPrices('Sizes 38 to 44, 3 colours, 100% cotton', [1800]).length === 0,
)

log.info(`\n${passed}/${total} passed`)
process.exit(passed === total ? 0 : 1)
