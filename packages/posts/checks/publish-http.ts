import { log } from '@omni/log'

/**
 * Checks posting against a fake Meta, no real Page or Instagram account needed: each kind of post is sent the way
 * Meta's docs say (words, one photo, several photos; an Instagram photo, a carousel), Meta's refusals come through
 * in its words, results read as likes and comments, and the apps' rules and the price check catch what they should.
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
const { facebookPage, instagramAccount, instagramWait, PublishError } = await import('../src/index.ts')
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

given({ body: { id: '501', post_id: '1001_78' } }, { body: {} })
r = await outcome(fb.publish({ caption: 'Blue set', photos: [photo(1)] }))
check(
  'one photo is uploaded to /photos with its caption',
  path(0) === '/v23.0/1001/photos' &&
    calls[0]?.form?.get('caption') === 'Blue set' &&
    calls[0]?.form?.get('source') instanceof Blob,
)
check('a photo post gives its post id, not the photo id', r.value?.externalId === '1001_78')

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
check(
  'then media_publish with the container',
  path(2) === '/v23.0/1001/media_publish' && params(2).get('creation_id') === 'c1',
)
check(
  'the post and its permalink come back',
  r.value?.externalId === 'm1' && r.value?.url === 'https://www.instagram.com/p/abc/',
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
r = await outcome(ig.publish({ caption: 'Two looks', photos: [photo(1), photo(2)] }))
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

given({ body: {} })
r = await outcome(ig.publish({ caption: 'x', photos: [{ ...photo(1), url: undefined }] }))
check('no public address: nothing is sent', r.error instanceof PublishError && calls.length === 0)

given({ body: { like_count: 40, comments_count: 5, saved_count: 7, shares_count: 1 } })
const igStats = await ig.stats('m1')
check(
  'results read as likes, comments, saves and shares',
  igStats.likes === 40 && igStats.comments === 5 && igStats.saves === 7 && igStats.shares === 1,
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
