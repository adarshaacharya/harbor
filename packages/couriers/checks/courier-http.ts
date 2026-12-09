import { log } from '@harbor/log'

/**
 * Checks the courier plugs against a fake courier, no real Pathao, Steadfast or Nepal Can Move needed: each sends
 * the booking the courier's way (its sign-in, local phone, cash to collect), a booking is never sent twice, the
 * courier's statuses read as booked, moving, delivered or returned, and its refusals come through in its words.
 *
 *   pnpm --filter @harbor/couriers check:http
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

const { CourierError, ncm, pathao, redx, shiprocket, steadfast } = await import('../src/index.ts')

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

log.info('# Courier checks\n')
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

const rx = redx({ token: 'rxjwt' }, true)
{
  given({ body: {} })
  const r = await outcome(rx.book(bd))
  check('RedX without an area: asks for one, nothing sent', r.error instanceof CourierError && calls.length === 0)
}
{
  given({ body: { tracking_id: '20A312THJDJ8' } })
  const r = await outcome(
    rx.book({ ...bd, weightKg: 0.5, value: 1800, area: { areaId: '2', areaName: 'Dhanmondi (1209)' } }),
  )
  const sent = json(0)
  check(
    'RedX: token header, area id and name, weight in grams, cash and value as text',
    calls[0]?.url === 'https://sandbox.redx.com.bd/v1.0.0-beta/parcel' &&
      calls[0]?.headers.get('api-access-token') === 'Bearer rxjwt' &&
      sent.delivery_area_id === 2 &&
      sent.delivery_area === 'Dhanmondi (1209)' &&
      sent.parcel_weight === 500 &&
      sent.cash_collection_amount === '1800' &&
      sent.value === '1800' &&
      sent.customer_phone === '01712345678' &&
      r.value?.trackingNumber === '20A312THJDJ8',
    JSON.stringify({ sent, r }),
  )
}
{
  given({ body: { parcel: { status: 'delivered' } } })
  const r = await outcome(rx.track('20A312THJDJ8'))
  check('RedX delivered: delivered', r.value?.stage === 'delivered', JSON.stringify(r))
}
{
  given({ body: { areas: [{ id: 2, name: 'Dhanmondi', post_code: 1209, division_name: 'Dhaka', zone_id: 1 }] } })
  const r = await outcome(rx.areas?.('area') ?? Promise.resolve([]))
  check(
    'RedX areas with their postcode',
    r.value?.[0]?.name === 'Dhanmondi (1209)' && r.value[0].id === '2',
    JSON.stringify(r),
  )
}

const sr = shiprocket({ email: 'api@shop.in', password: 'pw', pickupLocation: 'Home' })
const india = { ...booking, phone: '+919812345678', country: 'IN', city: 'Pune', value: 1800 }
{
  given({ body: {} })
  const r = await outcome(sr.book(india))
  check(
    'Shiprocket without PIN code and state: asks for them, nothing sent',
    r.error instanceof CourierError && calls.length === 0,
  )
}
{
  given(
    { body: { token: 'srjwt' } },
    {
      body: { status: 1, payload: { awb_code: '14326421307048', courier_name: 'Xpressbees 5kg', order_id: 222521420 } },
    },
  )
  const r = await outcome(sr.book({ ...india, postcode: '411001', state: 'Maharashtra' }))
  const sent = json(1)
  check(
    'Shiprocket: login token, one-call shipment with PIN, state, COD and the pickup location, its AWB back',
    calls[0]?.url.endsWith('/v1/external/auth/login') &&
      calls[1]?.url.endsWith('/v1/external/shipments/create/forward-shipment') &&
      calls[1]?.headers.get('authorization') === 'Bearer srjwt' &&
      sent.billing_pincode === '411001' &&
      sent.billing_state === 'Maharashtra' &&
      sent.payment_method === 'COD' &&
      sent.pickup_location === 'Home' &&
      sent.billing_phone === '9812345678' &&
      r.value?.trackingNumber === '14326421307048',
    JSON.stringify({ sent, r }),
  )
}
{
  given({ body: { status: 0, message: 'No courier serviceable for this pincode' } })
  const r = await outcome(sr.book({ ...india, postcode: '000000', state: 'Maharashtra' }))
  check(
    'Shiprocket can’t place it: its reason comes through',
    r.error?.message === 'Shiprocket: No courier serviceable for this pincode',
    r.error?.message,
  )
}
// Shiprocket's label: from the booking's answer when it has one, else asked for once; a label that can't be had never
// fails the booking (the parcel is booked either way).
{
  const placed = { ...india, postcode: '411001', state: 'Maharashtra' }
  const labelled = shiprocket({ email: 'label1@shop.in', password: 'pw', pickupLocation: 'Home' })
  given(
    { body: { token: 't1' } },
    { body: { status: 1, payload: { awb_code: '111', shipment_id: 9001, label_url: 'https://sr.example/l/111.pdf' } } },
  )
  const a = await outcome(labelled.book(placed))
  check(
    'Shiprocket label in the booking’s answer: kept, nothing more asked',
    a.value?.labelUrl === 'https://sr.example/l/111.pdf' && calls.length === 2,
    JSON.stringify({ a, calls: calls.map((c) => c.url) }),
  )

  const asked = shiprocket({ email: 'label2@shop.in', password: 'pw', pickupLocation: 'Home' })
  given(
    { body: { token: 't2' } },
    { body: { status: 1, payload: { awb_code: '222', shipment_id: 9002 } } },
    { body: { label_created: 1, label_url: 'https://sr.example/l/222.pdf', response: 'Label has been created' } },
  )
  const b = await outcome(asked.book(placed))
  check(
    'Shiprocket label not in the answer: asked for by shipment id',
    calls[2]?.url.endsWith('/v1/external/courier/generate/label') &&
      JSON.stringify(json(2)) === JSON.stringify({ shipment_id: [9002] }) &&
      calls[2]?.headers.get('authorization') === 'Bearer t2' &&
      b.value?.labelUrl === 'https://sr.example/l/222.pdf',
    JSON.stringify({ b, sent: json(2) }),
  )

  const failing = shiprocket({ email: 'label3@shop.in', password: 'pw', pickupLocation: 'Home' })
  given(
    { body: { token: 't3' } },
    { body: { status: 1, payload: { awb_code: '333', shipment_id: 9003 } } },
    { status: 422, body: { message: 'Label could not be generated' } },
  )
  const c = await outcome(failing.book(placed))
  check(
    'Shiprocket label fails: still booked, just no label',
    c.value?.trackingNumber === '333' && c.value.labelUrl === undefined && c.error === null,
    JSON.stringify(c),
  )
}
{
  given({ body: { tracking_data: { track_status: 1, shipment_track: [{ current_status: 'RTO Delivered' }] } } })
  const r = await outcome(sr.track('14326421307048'))
  check('Shiprocket RTO: returned, not delivered', r.value?.stage === 'returned', JSON.stringify(r))
}

// Prices for picking a courier: asked only with the place each needs, and never sent without it.
{
  given({ body: { data: { price: 100, discount: 0, final_price: 95.5 } } })
  const r = await outcome(p.quote({ ...booking, area: { cityId: '52', zoneId: '1070' } }))
  const sent = json(0)
  check(
    'Pathao price: the price plan for the city and zone, its final price',
    calls[0]?.url === 'https://courier-api-sandbox.pathao.com/aladdin/api/v1/merchant/price-plan' &&
      sent.store_id === 130820 &&
      sent.recipient_city === 52 &&
      sent.recipient_zone === 1070 &&
      sent.item_weight === 0.5 &&
      r.value === 95.5,
    JSON.stringify({ url: calls[0]?.url, sent, r }),
  )
}
{
  given()
  const r = await outcome(p.quote(booking))
  check('Pathao price without a city and zone: none, and nothing asked', r.value === null && calls.length === 0)
}
{
  given({ body: { charge: '150.00', delivery_charge: '150.00' } })
  const r = await outcome(n.quote({ ...booking, area: { branch: 'POKHARA' } }))
  const url = new URL(calls[0]?.url ?? 'http://x')
  check(
    'Nepal Can Move price: door to door from the pickup branch to the customer’s',
    url.pathname === '/api/v1/shipping-rate' &&
      url.searchParams.get('creation') === 'TINKUNE' &&
      url.searchParams.get('destination') === 'POKHARA' &&
      url.searchParams.get('type') === 'Pickup/Collect' &&
      calls[0]?.headers.get('authorization') === 'Token ncmtoken' &&
      r.value === 150,
    JSON.stringify({ url: calls[0]?.url, r }),
  )
}
{
  given()
  const r = await outcome(n.quote(booking))
  check('Nepal Can Move price without a branch: none, and nothing asked', r.value === null && calls.length === 0)
}

{
  const rx = redx({ token: 'rxtoken', pickupAreaId: '1' }, true)
  given({ body: { deliveryCharge: 60, codCharge: 15 } })
  const r = await outcome(rx.quote({ ...booking, area: { areaId: '42', areaName: 'Mirpur' } }))
  const url = new URL(calls[0]?.url ?? 'http://x')
  check(
    'RedX price: charge calculator from the shop’s area, weight in grams, delivery plus cash charge',
    url.pathname.endsWith('/charge/charge_calculator') &&
      url.searchParams.get('pickup_area_id') === '1' &&
      url.searchParams.get('delivery_area_id') === '42' &&
      url.searchParams.get('weight') === '200' &&
      url.searchParams.get('cash_collection_amount') === '1800' &&
      r.value === 75,
    JSON.stringify({ url: calls[0]?.url, r }),
  )
  given()
  const none = await outcome(redx({ token: 'rxtoken' }, true).quote({ ...booking, area: { areaId: '42' } }))
  check('RedX price without the shop’s area: none, and nothing asked', none.value === null && calls.length === 0)
}
{
  const srq = shiprocket({ email: 'q@example.com', password: 'pw', pickupLocation: 'Home', pickupPostcode: '400001' })
  given(
    { body: { token: 'srtok' } },
    { body: { data: { available_courier_companies: [{ freight_charge: 82.5 }, { freight_charge: 64 }] } } },
  )
  const r = await outcome(srq.quote({ ...booking, postcode: '110001' }))
  const url = new URL(calls.at(-1)?.url ?? 'http://x')
  check(
    'Shiprocket price: the cheapest freight between the two PIN codes',
    url.pathname === '/v1/external/courier/serviceability/' &&
      url.searchParams.get('pickup_postcode') === '400001' &&
      url.searchParams.get('delivery_postcode') === '110001' &&
      url.searchParams.get('cod') === '1' &&
      r.value === 64,
    JSON.stringify({ url: calls.at(-1)?.url, r }),
  )
}

log.info(`\n${passed}/${total} passed`)
process.exit(passed === total ? 0 : 1)
