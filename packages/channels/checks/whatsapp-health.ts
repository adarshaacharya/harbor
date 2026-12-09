/**
 * Checks reading a WhatsApp number's health against a fake Graph API, no real number needed: the fields asked for and
 * the token, each rating and daily tier, Meta's refusal in its words, an answer of the wrong shape, a busy server
 * tried again; and when the team is told (only when it got worse, or the number was newly flagged).
 *
 *   pnpm --filter @harbor/channels check:health
 */
type Reply = { status?: number; body?: unknown }
let replies: Reply[] = []
const calls: Request[] = []
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const request = new Request(input, init)
  calls.push(request)
  const reply = replies[Math.min(calls.length - 1, replies.length - 1)] ?? {}
  return new Response(JSON.stringify(reply.body ?? {}), {
    status: reply.status ?? 200,
    headers: { 'content-type': 'application/json' },
  })
}) as typeof fetch

const { whatsappHealth, gotWorse } = await import('../src/whatsapp-health.ts')
let passed = 0
let total = 0
const check = (name: string, ok: boolean, detail = '') => {
  total++
  if (ok) passed++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}
const given = (...next: Reply[]) => {
  replies = next
  calls.length = 0
}
const account = { phoneNumberId: '1099', accessToken: 'tok', graphVersion: 'v25.0' }
const outcome = <T>(p: Promise<T>) =>
  p.then(
    (value) => ({ value, error: null as Error | null }),
    (error: Error) => ({ value: null, error }),
  )

given({ body: { quality_rating: 'GREEN', messaging_limit_tier: 'TIER_1K', status: 'CONNECTED' } })
let r = await outcome(whatsappHealth(account))
const url = new URL(calls[0]?.url ?? 'http://x')
check(
  'asks the number for its quality, tier and status',
  url.pathname === '/v25.0/1099' && url.searchParams.get('fields') === 'quality_rating,messaging_limit_tier,status',
  url.toString(),
)
check('with the shop’s token', calls[0]?.headers.get('authorization') === 'Bearer tok')
check(
  'a green number on the 1K tier',
  r.value?.quality === 'GREEN' && r.value.dailyLimit === 1000 && r.value.status === 'CONNECTED',
  JSON.stringify(r.value),
)

given({ body: { quality_rating: 'red', messaging_limit_tier: 'TIER_UNLIMITED' } })
r = await outcome(whatsappHealth(account))
check('a red rating in any case, unlimited as no limit', r.value?.quality === 'RED' && r.value.dailyLimit === null)

given({ body: {} })
r = await outcome(whatsappHealth(account))
check('not rated yet', r.value?.quality === 'UNKNOWN' && r.value.status === null)

given({ status: 401, body: { error: { message: 'Error validating access token' } } })
r = await outcome(whatsappHealth(account))
check('a refused token comes back in Meta’s words', /Error validating access token/.test(r.error?.message ?? ''))
check('...and isn’t tried again', calls.length === 1, String(calls.length))

given({ body: { quality_rating: 42 } })
r = await outcome(whatsappHealth(account))
check('an answer of the wrong shape is an error, not a guess', /didn’t expect/.test(r.error?.message ?? ''))

given({ status: 503, body: {} }, { body: { quality_rating: 'YELLOW' } })
r = await outcome(whatsappHealth(account))
check('a busy server is tried again', r.value?.quality === 'YELLOW' && calls.length === 2, String(calls.length))

const h = (quality: 'GREEN' | 'YELLOW' | 'RED' | 'UNKNOWN', status: string | null = 'CONNECTED') => ({
  quality,
  dailyLimit: 1000,
  status,
})
check('green to yellow tells the team', gotWorse(h('GREEN'), h('YELLOW')))
check('yellow to red tells the team', gotWorse(h('YELLOW'), h('RED')))
check('staying yellow doesn’t again', !gotWorse(h('YELLOW'), h('YELLOW')))
check('getting better doesn’t', !gotWorse(h('RED'), h('GREEN')))
check('a first reading of green doesn’t', !gotWorse(undefined, h('GREEN')))
check('a first reading of yellow does', gotWorse(undefined, h('YELLOW')))
check('newly flagged does', gotWorse(h('GREEN'), h('GREEN', 'FLAGGED')))
check('still flagged doesn’t again', !gotWorse(h('GREEN', 'FLAGGED'), h('GREEN', 'FLAGGED')))

console.log(`\n${passed}/${total} passed`)
process.exit(passed === total ? 0 : 1)
