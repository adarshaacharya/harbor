/**
 * Checks the courier plugs against a fake courier, no real Pathao, Steadfast or Nepal Can Move needed: each sends
 * the booking the courier's way (its sign-in, local phone, cash to collect), a booking is never sent twice, the
 * courier's statuses read as booked, moving, delivered or returned, and its refusals come through in its words.
 *
 *   pnpm --filter @omni/couriers check:http
 */
type Reply = { status?: number; body?: unknown }
let replies: Reply[] = []
const calls: { url: string; method: string; headers: Headers; body: string }[] = []

// Set before the plugs load: their HTTP client takes `fetch` when it's created.
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const request = new Request(input, init)
  calls.push({ url: request.url, method: request.method, headers: request.headers, body: await request.text() })
  const reply = replies[Math.min(calls.length - 1, replies.length - 1)] ?? {}
  return new Response(JSON.stringify(reply.body ?? {}), {
    status: reply.status ?? 200,
    headers: { 'content-type': 'application/json' },
  })
}) as typeof fetch

const { CourierError, ncm, pathao, steadfast } = await import('../src/index.ts')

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
const json = (i: number) => JSON.parse(calls[i]?.body || '{}')

const booking = {
  reference: '1042',
  name: 'Maya Chen',
  phone: '+9779841234567',
  address: 'Jhamsikhel Road 4',
  city: 'Lalitpur',
  country: 'NP',
  cashToCollect: 1800,
  weightKg: 0.2,
  items: 2,
  description: '2× Linen kurta',
}

console.log('# Courier checks\n')
const p = pathao(
  { clientId: 'cid', clientSecret: 'sec', username: 'shop@example.com', password: 'pw', storeId: '130820' },
  true,
)
{
  given(
    { body: { access_token: 'tok', token_type: 'Bearer', expires_in: 432000 } },
    { body: { data: { consignment_id: 'DL121224VS8TTJ', order_status: 'Pending', delivery_fee: 83.46 } } },
  )
  const r = await outcome(p.book(booking))
  const token = json(0)
  const sent = json(1)
  check(
    'Pathao: token from the merchant login, booking with Bearer, local phone, store id, weight at least 0.5 kg',
    calls[0]?.url === 'https://courier-api-sandbox.pathao.com/aladdin/api/v1/issue-token' &&
      token.grant_type === 'password' &&
      calls[1]?.headers.get('authorization') === 'Bearer tok' &&
      sent.recipient_phone === '9841234567' &&
      sent.store_id === 130820 &&
      sent.amount_to_collect === 1800 &&
      sent.item_weight === 0.5 &&
      sent.merchant_order_id === '1042' &&
      !('recipient_city' in sent) &&
      r.value?.trackingNumber === 'DL121224VS8TTJ' &&
      r.value.fee === 83.46,
    JSON.stringify({ token, sent, r }),
  )
}
{
  given({ body: { data: { consignment_id: 'DL2', order_status: 'Pending', delivery_fee: 80 } } })
  const r = await outcome(p.book({ ...booking, area: { cityId: '65', zoneId: '482' } }))
  const sent = json(0)
  check(
    'Pathao: token reused, a chosen city and zone sent as numbers',
    calls.length === 1 &&
      sent.recipient_city === 65 &&
      sent.recipient_zone === 482 &&
      r.value?.trackingNumber === 'DL2',
    JSON.stringify({ n: calls.length, sent }),
  )
}
{
  given({ status: 502 }, { body: { data: { consignment_id: 'X', order_status: 'Pending', delivery_fee: 1 } } })
  const r = await outcome(p.book(booking))
  check('Pathao down while booking: not booked twice', r.error instanceof CourierError && calls.length === 1)
}
{
  given({
    status: 422,
    body: { message: 'Please fix the given errors', errors: { recipient_phone: ['The recipient phone is invalid.'] } },
  })
  const r = await outcome(p.book(booking))
  check(
    'Pathao refuses: its own words come through',
    r.error?.message === 'Pathao: The recipient phone is invalid.',
    r.error?.message,
  )
}
{
  given({ body: { data: { order_status: 'Delivered', order_status_slug: 'Delivered' } } })
  const delivered = await outcome(p.track('DL2'))
  given({ body: { data: { order_status: 'Returned To Merchant', order_status_slug: 'Returned_to_Merchant' } } })
  const returned = await outcome(p.track('DL2'))
  given({ body: { data: { order_status: 'In Transit', order_status_slug: 'In_Transit' } } })
  const moving = await outcome(p.track('DL2'))
  check(
    'Pathao statuses: delivered, returned, moving',
    delivered.value?.stage === 'delivered' && returned.value?.stage === 'returned' && moving.value?.stage === 'moving',
    JSON.stringify([delivered, returned, moving]),
  )
}
{
  given({ body: { data: { data: [{ zone_id: 482, zone_name: 'Kathmandu' }] } } })
  const r = await outcome(p.areas?.('zone', '65') ?? Promise.resolve([]))
  check(
    'Pathao zones in a city',
    calls[0]?.url.endsWith('/aladdin/api/v1/cities/65/zone-list') && r.value?.[0]?.id === '482',
    JSON.stringify(r),
  )
}

const s = steadfast({ apiKey: 'k', secretKey: 's' })
const bd = { ...booking, phone: '+8801712345678', country: 'BD', city: 'Dhaka' }
{
  given({
    body: { status: 200, consignment: { consignment_id: 1424107, tracking_code: '15BAEB8A', status: 'in_review' } },
  })
  const r = await outcome(s.book(bd))
  const sent = json(0)
  check(
    'Steadfast: key and secret headers, invoice, local 11-digit phone, cash to collect',
    calls[0]?.headers.get('api-key') === 'k' &&
      calls[0]?.headers.get('secret-key') === 's' &&
      sent.invoice === '1042' &&
      sent.recipient_phone === '01712345678' &&
      sent.cod_amount === 1800 &&
      r.value?.trackingNumber === '1424107',
    JSON.stringify({ sent, r }),
  )
}
{
  given({ body: { status: 400, errors: { invoice: ['The invoice has already been taken.'] } } })
  const r = await outcome(s.book(bd))
  check(
    'Steadfast says no inside a 200 reply: its words come through',
    r.error?.message === 'Steadfast: The invoice has already been taken.',
    r.error?.message,
  )
}
{
  given({ body: { status: 200, delivery_status: 'delivered_approval_pending' } })
  const r = await outcome(s.track('1424107'))
  check('Steadfast delivered (waiting approval): delivered', r.value?.stage === 'delivered', JSON.stringify(r))
}

const n = ncm({ token: 'ncmtoken', pickupBranch: 'TINKUNE' }, true)
{
  given({ body: {} })
  const r = await outcome(n.book(booking))
  check(
    'Nepal Can Move without a branch: asks for one, nothing sent',
    r.error instanceof CourierError && calls.length === 0,
  )
}
{
  given({ body: { message: 'Order Successfully Created', orderid: 3001 } })
  const r = await outcome(n.book({ ...booking, area: { branch: 'POKHARA' } }))
  const sent = json(0)
  check(
    'Nepal Can Move: Token header, pickup and delivery branches, cash as 2 decimals, our reference',
    calls[0]?.url === 'https://demo.nepalcanmove.com/api/v1/order/create' &&
      calls[0]?.headers.get('authorization') === 'Token ncmtoken' &&
      sent.fbranch === 'TINKUNE' &&
      sent.branch === 'POKHARA' &&
      sent.cod_charge === '1800.00' &&
      sent.vref_id === '1042' &&
      sent.phone === '9841234567' &&
      r.value?.trackingNumber === '3001',
    JSON.stringify({ sent, r }),
  )
}
{
  given({ body: { last_delivery_status: 'Delivered' } })
  const delivered = await outcome(n.track('3001'))
  given({ body: { last_delivery_status: 'Returned to Vendor' } })
  const returned = await outcome(n.track('3001'))
  check(
    'Nepal Can Move statuses: delivered, returned',
    delivered.value?.stage === 'delivered' && returned.value?.stage === 'returned',
    JSON.stringify([delivered, returned]),
  )
}
{
  given({ body: [{ name: 'POKHARA', code: 'PKR' }, { name: 'TINKUNE' }] })
  const r = await outcome(n.areas?.('branch') ?? Promise.resolve([]))
  check('Nepal Can Move branches by name', r.value?.map((b) => b.name).join() === 'POKHARA,TINKUNE', JSON.stringify(r))
}

console.log(`\n${passed}/${total} passed`)
process.exit(passed === total ? 0 : 1)
