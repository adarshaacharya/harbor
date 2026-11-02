/**
 * Checks the payment providers' calls against a fake provider, no real Khalti, eSewa or Stripe needed: a check of
 * a payment is retried when the provider is briefly down, a new payment is never started twice, an expired one
 * reads as not paid while a server error stays an error, and Stripe gets an idempotency key.
 *
 *   pnpm --filter @omni/payments check:http
 */
type Reply = { status?: number; body?: unknown }
let replies: Reply[] = []
const calls: { url: string; headers: Headers }[] = []

// Set before the providers load: their HTTP client takes `fetch` when it's created.
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const request = new Request(input, init)
  calls.push({ url: request.url, headers: request.headers })
  const reply = replies[Math.min(calls.length - 1, replies.length - 1)] ?? {}
  return new Response(JSON.stringify(reply.body ?? {}), {
    status: reply.status ?? 200,
    headers: { 'content-type': 'application/json' },
  })
}) as typeof fetch

const { esewa, khalti, PaymentError, stripe } = await import('../src/index.ts')

const given = (...next: Reply[]) => {
  replies = next
  calls.length = 0
}
let passed = 0
let total = 0
const check = (name: string, ok: boolean, detail = '') => {
  total++
  if (ok) passed++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}
const outcome = <T>(p: Promise<T>) =>
  p.then(
    (value) => ({ value, error: null as Error | null }),
    (error: Error) => ({ value: null, error }),
  )

const start = {
  reference: 'pay_123',
  amount: 1800,
  currency: 'NPR',
  description: 'Order #1001',
  returnUrl: 'https://shop.example.com/pay/return',
  cancelUrl: 'https://shop.example.com/pay/cancel',
  websiteUrl: 'https://shop.example.com',
}
const k = khalti({ secretKey: 'test' }, true)

console.log('# Payment provider checks\n')
{
  given({ status: 503 }, { body: { status: 'Completed', transaction_id: 'T1' } })
  const r = await outcome(k.confirm({ providerRef: 'pidx1', amount: 1800, query: {} }))
  check('Khalti briefly down while checking: tried again, paid', r.value?.paid === true && calls.length === 2)
}
{
  given({ status: 400, body: { status: 'Expired' } })
  const r = await outcome(k.confirm({ providerRef: 'pidx1', amount: 1800, query: {} }))
  check(
    'Khalti says expired: not paid, and the reason says expired',
    r.value?.paid === false && /expired/i.test(r.value.status),
    JSON.stringify(r),
  )
}
{
  given({ status: 500 }, { status: 500 }, { status: 500 }, { status: 500 })
  const r = await outcome(k.confirm({ providerRef: 'pidx1', amount: 1800, query: {} }))
  check(
    'Khalti keeps failing: an error, not “not paid”',
    r.error instanceof PaymentError && calls.length === 4,
    `${r.error?.message} · ${calls.length} calls`,
  )
}
{
  given({ status: 502 }, { body: { pidx: 'p', payment_url: 'https://pay' } })
  const r = await outcome(k.start(start))
  check('Khalti down while starting: not started twice', r.error instanceof PaymentError && calls.length === 1)
}
{
  given({ status: 401, body: { detail: 'Invalid token.' } })
  const r = await outcome(k.start(start))
  check(
    'Khalti refuses the key: its words come through',
    r.error?.message === 'Khalti: Invalid token.',
    r.error?.message,
  )
}
{
  given({ body: { unexpected: true } })
  const r = await outcome(k.start(start))
  check(
    'Khalti answers oddly: says so, no crash',
    r.error?.message === 'Khalti answered in a way we didn’t expect.',
    r.error?.message,
  )
}
{
  given({ status: 503 }, { body: { status: 'COMPLETE', ref_id: 'R1' } })
  const r = await outcome(
    esewa({ productCode: 'EPAYTEST', secretKey: 'x' }, true).confirm({ providerRef: 'u', amount: 1800, query: {} }),
  )
  check('eSewa briefly down while checking: tried again, paid', r.value?.paid === true && calls.length === 2)
}
{
  given({ status: 500 }, { body: { id: 'cs_1', url: 'https://checkout.stripe.com/x' } })
  const r = await outcome(stripe({ secretKey: 'sk_test' }).start(start))
  const keys = calls.map((c) => c.headers.get('idempotency-key'))
  check(
    'Stripe down while starting: sent again with the same idempotency key',
    r.value?.providerRef === 'cs_1' && calls.length === 2 && keys.every((key) => key === 'checkout-pay_123'),
    JSON.stringify(keys),
  )
}

console.log(`\n${passed}/${total} passed`)
process.exit(passed === total ? 0 : 1)
