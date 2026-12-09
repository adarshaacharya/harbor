import { log } from '@harbor/log'

/**
 * Checks the payment providers' calls against a fake provider, no real Khalti, eSewa or Stripe needed: a check of
 * a payment is retried when the provider is briefly down, a new payment is never started twice, an expired one
 * reads as not paid while a server error stays an error, Stripe gets an idempotency key, and Mollie and Razorpay
 * get the amount in their own format and count only a full payment as paid, and PayPal reuses its token and
 * captures an approved payment once; Paystack and Flutterwave need an email, and Xendit a country it serves.
 *
 *   pnpm --filter @harbor/payments check:http
 */
type Reply = { status?: number; body?: unknown }
let replies: Reply[] = []
const calls: { url: string; headers: Headers; body: string }[] = []

// Set before the providers load: their HTTP client takes `fetch` when it's created.
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const request = new Request(input, init)
  calls.push({ url: request.url, headers: request.headers, body: await request.text() })
  const reply = replies[Math.min(calls.length - 1, replies.length - 1)] ?? {}
  return new Response(JSON.stringify(reply.body ?? {}), {
    status: reply.status ?? 200,
    headers: { 'content-type': 'application/json' },
  })
}) as typeof fetch

const { esewa, flutterwave, khalti, mollie, PaymentError, paypal, paystack, razorpay, stripe, xendit } = await import(
  '../src/index.ts'
)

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

log.info('# Payment provider checks\n')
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

{
  given({
    body: {
      id: 'tr_1',
      status: 'open',
      amount: { value: '1800.00', currency: 'EUR' },
      _links: { checkout: { href: 'https://www.mollie.com/checkout/x' } },
    },
  })
  const r = await outcome(mollie({ secretKey: 'test_x' }).start({ ...start, currency: 'EUR' }))
  const sent = JSON.parse(calls[0]?.body ?? '{}')
  check(
    'Mollie: key as Bearer, amount as "1800.00", its checkout link back',
    calls[0]?.headers.get('authorization') === 'Bearer test_x' &&
      sent.amount?.value === '1800.00' &&
      r.value?.kind === 'redirect' &&
      r.value.providerRef === 'tr_1',
    JSON.stringify({ sent, r }),
  )
}
{
  given({
    body: {
      id: 'tr_1',
      status: 'open',
      amount: { value: '1800', currency: 'JPY' },
      _links: { checkout: { href: 'https://x' } },
    },
  })
  const r = await outcome(mollie({ secretKey: 'test_x' }).start({ ...start, currency: 'JPY' }))
  const sent = JSON.parse(calls[0]?.body ?? '{}')
  check('Mollie: yen sent without decimals', sent.amount?.value === '1800', JSON.stringify({ sent, r }))
}
{
  given({ status: 502 }, { body: {} })
  const r = await outcome(mollie({ secretKey: 'test_x' }).start({ ...start, currency: 'EUR' }))
  check('Mollie down while starting: not started twice', r.error instanceof PaymentError && calls.length === 1)
}
{
  given({ status: 503 }, { body: { id: 'tr_1', status: 'paid', amount: { value: '1800.00', currency: 'EUR' } } })
  const r = await outcome(mollie({ secretKey: 'test_x' }).confirm({ providerRef: 'tr_1', amount: 1800, query: {} }))
  check('Mollie briefly down while checking: tried again, paid', r.value?.paid === true && calls.length === 2)
}
{
  given({ body: { id: 'tr_1', status: 'paid', amount: { value: '18.00', currency: 'EUR' } } })
  const r = await outcome(mollie({ secretKey: 'test_x' }).confirm({ providerRef: 'tr_1', amount: 1800, query: {} }))
  check('Mollie paid less than the order: not paid', r.value?.paid === false, JSON.stringify(r))
}
{
  given({ body: { id: 'plink_1', short_url: 'https://rzp.io/i/x', status: 'created' } })
  const r = await outcome(razorpay({ keyId: 'rzp_test_k', secretKey: 's' }).start({ ...start, currency: 'INR' }))
  const sent = JSON.parse(calls[0]?.body ?? '{}')
  check(
    'Razorpay: key id and secret as Basic, amount in paise, its short link back',
    calls[0]?.headers.get('authorization') === `Basic ${btoa('rzp_test_k:s')}` &&
      sent.amount === 180000 &&
      sent.callback_method === 'get' &&
      sent.reference_id === 'pay_123' &&
      r.value?.kind === 'redirect' &&
      r.value.url === 'https://rzp.io/i/x',
    JSON.stringify({ sent, r }),
  )
}
{
  given({ status: 400, body: { error: { message: 'reference_id already exists' } } })
  const r = await outcome(razorpay({ keyId: 'k', secretKey: 's' }).start({ ...start, currency: 'INR' }))
  check(
    'Razorpay refuses: its words come through',
    r.error?.message === 'Razorpay: reference_id already exists',
    r.error?.message,
  )
}
{
  given({ body: { id: 'plink_1', short_url: 'x', status: 'partially_paid', amount_paid: 50000, payments: null } })
  const r = await outcome(
    razorpay({ keyId: 'k', secretKey: 's' }).confirm({ providerRef: 'plink_1', amount: 1800, query: {} }),
  )
  check('Razorpay part paid: not paid', r.value?.paid === false && r.value.status === 'partially_paid')
}
{
  given({
    body: { id: 'plink_1', short_url: 'x', status: 'paid', amount_paid: 180000, payments: [{ payment_id: 'pay_9' }] },
  })
  const r = await outcome(
    razorpay({ keyId: 'k', secretKey: 's' }).confirm({ providerRef: 'plink_1', amount: 1800, query: {} }),
  )
  check('Razorpay paid: paid, with its payment id', r.value?.paid === true && r.value.transactionId === 'pay_9')
}

const tokenReply = { body: { access_token: 'tok', expires_in: 32400 } }
const pp = paypal({ clientId: 'cid', secretKey: 'sec' }, true)
{
  given(tokenReply, {
    body: {
      id: 'ORD1',
      status: 'PAYER_ACTION_REQUIRED',
      links: [{ href: 'https://www.sandbox.paypal.com/checkoutnow?token=ORD1', rel: 'payer-action' }],
    },
  })
  const r = await outcome(pp.start({ ...start, currency: 'USD' }))
  const order = calls[1]
  const sent = JSON.parse(order?.body ?? '{}')
  check(
    'PayPal: token from id and secret, order with Bearer, request id and "1800.00", payer link back',
    calls[0]?.headers.get('authorization') === `Basic ${btoa('cid:sec')}` &&
      calls[0]?.url.startsWith('https://api-m.sandbox.paypal.com/v1/oauth2/token') &&
      order?.headers.get('authorization') === 'Bearer tok' &&
      order?.headers.get('paypal-request-id') === 'order-pay_123' &&
      sent.purchase_units?.[0]?.amount?.value === '1800.00' &&
      r.value?.kind === 'redirect' &&
      r.value.url.includes('checkoutnow') &&
      r.value.providerRef === 'ORD1',
    JSON.stringify({ urls: calls.map((c) => c.url), sent, r }),
  )
}
{
  given({ body: { id: 'ORD2', status: 'PAYER_ACTION_REQUIRED', links: [{ href: 'https://x', rel: 'payer-action' }] } })
  const r = await outcome(pp.start({ ...start, currency: 'JPY' }))
  const sent = JSON.parse(calls[0]?.body ?? '{}')
  check(
    'PayPal: token reused, yen sent without decimals',
    calls.length === 1 && sent.purchase_units?.[0]?.amount?.value === '1800' && r.value?.providerRef === 'ORD2',
    JSON.stringify({ n: calls.length, sent }),
  )
}
{
  given({ body: { id: 'ORD1', status: 'PAYER_ACTION_REQUIRED' } })
  const r = await outcome(pp.confirm({ providerRef: 'ORD1', amount: 1800, query: {} }))
  check('PayPal not approved yet: not paid, nothing captured', r.value?.paid === false && calls.length === 1)
}
{
  const captured = {
    body: {
      id: 'ORD1',
      status: 'COMPLETED',
      purchase_units: [
        {
          payments: {
            captures: [{ id: 'CAP1', status: 'COMPLETED', amount: { value: '1800.00', currency_code: 'USD' } }],
          },
        },
      ],
    },
  }
  given({ body: { id: 'ORD1', status: 'APPROVED' } }, { status: 503 }, captured)
  const r = await outcome(pp.confirm({ providerRef: 'ORD1', amount: 1800, query: {} }))
  const captures = calls.filter((c) => c.url.endsWith('/capture'))
  check(
    'PayPal approved: captured (sent again once down, same request id), paid',
    r.value?.paid === true &&
      r.value.transactionId === 'CAP1' &&
      captures.length === 2 &&
      captures.every((c) => c.headers.get('paypal-request-id') === 'capture-ORD1'),
    JSON.stringify({ r, urls: calls.map((c) => c.url) }),
  )
}
{
  given({ status: 401, body: { error: 'invalid_client', error_description: 'Client Authentication failed' } })
  const r = await outcome(paypal({ clientId: 'wrong', secretKey: 'x' }, true).start({ ...start, currency: 'USD' }))
  check(
    'PayPal wrong keys: says to check them',
    r.error?.message === 'PayPal: check the client ID and secret.',
    r.error?.message,
  )
}

const withEmail = { ...start, customer: { email: 'maya@example.com', name: 'Maya Chen' } }
{
  given({ body: {} })
  const r = await outcome(paystack({ secretKey: 'sk_test' }).start({ ...start, currency: 'NGN' }))
  check(
    'Paystack without an email: asks for it, nothing sent',
    r.error instanceof PaymentError && /email/i.test(r.error.message) && calls.length === 0,
  )
}
{
  given({ body: { data: { authorization_url: 'https://checkout.paystack.com/x', reference: 'pay-123' } } })
  const r = await outcome(paystack({ secretKey: 'sk_test' }).start({ ...withEmail, currency: 'NGN' }))
  const sent = JSON.parse(calls[0]?.body ?? '{}')
  check(
    'Paystack: Bearer key, amount in kobo, a reference it allows, its checkout link back',
    calls[0]?.headers.get('authorization') === 'Bearer sk_test' &&
      sent.amount === 180000 &&
      sent.reference === 'pay-123' &&
      sent.email === 'maya@example.com' &&
      r.value?.kind === 'redirect' &&
      r.value.providerRef === 'pay-123',
    JSON.stringify({ sent, r }),
  )
}
{
  given({ body: { data: { status: 'abandoned', amount: 180000, currency: 'NGN', id: 7 } } })
  const r = await outcome(
    paystack({ secretKey: 'sk_test' }).confirm({ providerRef: 'pay-123', amount: 1800, query: {} }),
  )
  check('Paystack abandoned: not paid', r.value?.paid === false)
}
{
  given({ body: { data: { status: 'success', amount: 180000, currency: 'NGN', id: 7 } } })
  const r = await outcome(
    paystack({ secretKey: 'sk_test' }).confirm({ providerRef: 'pay-123', amount: 1800, query: {} }),
  )
  check('Paystack success for the full amount: paid', r.value?.paid === true && r.value.transactionId === '7')
}
{
  given({ body: { data: { link: 'https://checkout.flutterwave.com/v3/hosted/pay/x' } } })
  const r = await outcome(flutterwave({ secretKey: 'FLWSECK_TEST' }).start({ ...withEmail, currency: 'KES' }))
  const sent = JSON.parse(calls[0]?.body ?? '{}')
  check(
    'Flutterwave: Bearer key, our reference, amount as is, the email, its link back',
    calls[0]?.headers.get('authorization') === 'Bearer FLWSECK_TEST' &&
      sent.tx_ref === 'pay_123' &&
      sent.amount === 1800 &&
      sent.currency === 'KES' &&
      sent.customer?.email === 'maya@example.com' &&
      r.value?.kind === 'redirect' &&
      r.value.providerRef === 'pay_123',
    JSON.stringify({ sent, r }),
  )
}
{
  given({ status: 404, body: { status: 'error', message: 'No transaction was found', data: null } })
  const r = await outcome(flutterwave({ secretKey: 'k' }).confirm({ providerRef: 'pay_123', amount: 1800, query: {} }))
  check('Flutterwave not found yet: not paid, not an error', r.value?.paid === false && !r.error, JSON.stringify(r))
}
{
  given({ body: { data: { id: 9, tx_ref: 'pay_123', status: 'successful', amount: 1000, currency: 'KES' } } })
  const r = await outcome(flutterwave({ secretKey: 'k' }).confirm({ providerRef: 'pay_123', amount: 1800, query: {} }))
  check('Flutterwave paid less than the order: not paid', r.value?.paid === false)
}
{
  given({ body: { data: { id: 9, tx_ref: 'pay_123', status: 'successful', amount: 1800, currency: 'KES' } } })
  const r = await outcome(flutterwave({ secretKey: 'k' }).confirm({ providerRef: 'pay_123', amount: 1800, query: {} }))
  check('Flutterwave successful for the full amount: paid', r.value?.paid === true && r.value.transactionId === '9')
}
{
  given({ body: { payment_session_id: 'ps-1', status: 'ACTIVE', payment_link_url: 'https://checkout.xendit.co/x' } })
  const r = await outcome(xendit({ secretKey: 'xnd_development_x' }).start({ ...start, currency: 'IDR' }))
  const sent = JSON.parse(calls[0]?.body ?? '{}')
  check(
    'Xendit: key as Basic username, country from the currency, its link back',
    calls[0]?.headers.get('authorization') === `Basic ${btoa('xnd_development_x:')}` &&
      sent.country === 'ID' &&
      sent.session_type === 'PAY' &&
      sent.mode === 'PAYMENT_LINK' &&
      sent.amount === 1800 &&
      r.value?.kind === 'redirect' &&
      r.value.providerRef === 'ps-1',
    JSON.stringify({ sent, r }),
  )
}
{
  given({ body: {} })
  const r = await outcome(xendit({ secretKey: 'x' }).start({ ...start, currency: 'USD', country: 'NP' }))
  check(
    'Xendit in dollars for a shop outside its countries: says where it works, nothing sent',
    r.error instanceof PaymentError && calls.length === 0,
  )
}
{
  given({ body: { payment_session_id: 'ps-1', status: 'COMPLETED', payment_id: 'py-1' } })
  const r = await outcome(xendit({ secretKey: 'x' }).confirm({ providerRef: 'ps-1', amount: 1800, query: {} }))
  check('Xendit completed: paid, with its payment id', r.value?.paid === true && r.value.transactionId === 'py-1')
}

log.info(`\n${passed}/${total} passed`)
process.exit(passed === total ? 0 : 1)
