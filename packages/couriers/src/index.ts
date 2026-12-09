import { type CallProblem, decodeBody, fetchLayer, retryCall, send, statusProblem } from '@harbor/http'
import { type CourierId, type CourierStage, localPhone } from '@harbor/shared'
import { Effect, ManagedRuntime, Schema } from 'effect'
import { type HttpClient, HttpClientRequest } from 'effect/http'

/**
 * Couriers as small plugins: each books a delivery for an order and later says where it stands, in the same words
 * for every courier. A booking is sent once: a failed one is never resent on its own, since a second booking is a
 * second parcel. Endpoints follow each courier's own docs or official plugin (see the plan doc's Courier plugs tab).
 */
export class CourierError extends Error {
  /**
   * The courier may have run the call even so (it timed out, couldn't be reached, or answered in a way we didn't
   * expect): for a booking, the parcel may exist. False when it plainly refused (4xx) or we never called it.
   */
  constructor(
    message: string,
    readonly unsure = false,
  ) {
    super(message)
  }
}

export type Booking = {
  /** Our order number, unique per shop: the courier's merchant reference. */
  reference: string
  name: string
  /** As saved on the order (standard form); each plug writes it the courier's way. */
  phone: string
  address: string
  city?: string | null
  country: string | null
  /** Cash the courier collects from the customer; 0 when it's paid already. */
  cashToCollect: number
  weightKg: number
  items: number
  description: string
  note?: string
  /** For couriers that need one (see COURIER_INFO.area): ids or a branch from areas(). */
  area?: { cityId?: string; zoneId?: string; areaId?: string; areaName?: string; branch?: string }
  /** PIN code and state, for couriers that need them (India). */
  postcode?: string
  state?: string
  /** What the order is worth, for couriers that insure by declared value. */
  value?: number
}
export type Booked = {
  trackingNumber: string
  status: string
  fee?: number
  /** The courier's own shipping label (a PDF), for couriers that make one with the booking. */
  labelUrl?: string
}
export type Tracked = { status: string; stage: CourierStage }
export type AreaOption = { id: string; name: string }
export type AreaLevel = 'city' | 'zone' | 'area' | 'branch'

export interface CourierPlug {
  id: CourierId
  book(booking: Booking): Promise<Booked>
  track(trackingNumber: string): Promise<Tracked>
  /** The courier's places to deliver to, for a booking that needs one: cities, then zones, then areas, or branches. */
  areas?(level: AreaLevel, parentId?: string): Promise<AreaOption[]>
  /** What the courier charges for this parcel, in its own currency; null when it needs an area first. */
  quote?(booking: Booking): Promise<number | null>
}

const ErrorReply = Schema.Struct({
  message: Schema.optional(Schema.String),
  detail: Schema.optional(Schema.String),
  error: Schema.optional(Schema.String),
  errors: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
})

/** The first message in a courier's error list ({ field: ["The phone is invalid"] }). */
const firstError = (errors?: Record<string, unknown>) => {
  const first = errors && Object.values(errors)[0]
  return Array.isArray(first) ? String(first[0] ?? '') : typeof first === 'string' ? first : undefined
}

/** One call to a courier: a time limit, its answer checked against `schema`, and its own words when it refuses. */
const call = <S extends Schema.Top>(name: string, request: HttpClientRequest.HttpClientRequest, schema: S) =>
  Effect.gen(function* () {
    const res = yield* send(request, { name })
    if (res.status >= 400) {
      const reply = yield* decodeBody(res, ErrorReply, '').pipe(Effect.orElseSucceed(() => null))
      const reason = firstError(reply?.errors) || reply?.message || reply?.detail || reply?.error
      return yield* statusProblem(res.status, `${name}: ${reason ?? `request failed (${res.status})`}`)
    }
    return yield* decodeBody(res, schema, `${name} answered in a way we didn’t expect.`)
  })

const runtime = ManagedRuntime.make(fetchLayer())

const runCourier = <A>(effect: Effect.Effect<A, CallProblem, HttpClient.HttpClient>) =>
  runtime.runPromise(
    effect.pipe(Effect.mapError((p) => new CourierError(p.message, !(p.status !== undefined && p.status < 500)))),
  )

const phoneFor = (booking: Booking, name: string) => {
  const phone = localPhone(booking.phone, booking.country)
  if (!phone) throw new CourierError(`${name} needs a full phone number on the order.`)
  return phone
}

// --- Pathao (Bangladesh, Nepal) --------------------------------------------------------------------

export type PathaoCredentials = {
  clientId: string
  clientSecret: string
  username: string
  password: string
  storeId: string
}

const PathaoToken = Schema.Struct({ access_token: Schema.String, expires_in: Schema.Unknown })
const PathaoList = <F extends string, N extends string>(id: F, name: N) =>
  Schema.Struct({
    data: Schema.Struct({
      data: Schema.Array(Schema.Struct({ [id]: Schema.Number, [name]: Schema.String } as Record<F | N, never>)),
    }),
  })
const PathaoOrder = Schema.Struct({
  data: Schema.Struct({ consignment_id: Schema.String, order_status: Schema.String, delivery_fee: Schema.Unknown }),
})
const PathaoPrice = Schema.Struct({ data: Schema.Struct({ final_price: Schema.Unknown }) })
const NcmRate = Schema.Struct({
  charge: Schema.optional(Schema.Unknown),
  delivery_charge: Schema.optional(Schema.Unknown),
})
const PathaoInfo = Schema.Struct({
  data: Schema.Struct({ order_status: Schema.String, order_status_slug: Schema.optional(Schema.String) }),
})

/** Access tokens by account, reused until shortly before they expire. */
const pathaoTokens = new Map<string, { token: string; until: number }>()

/**
 * Pathao's statuses in our words. It writes them as webhook events ("order.delivery-failed"), slugs
 * ("Delivery_Failed") or labels ("Delivery Failed") depending on where they come from, so all three read the same.
 */
export function pathaoStage(slug: string): CourierStage {
  const s = slug
    .toLowerCase()
    .replace(/^order\./, '')
    .replace(/[\s-]+/g, '_')
  if (s === 'delivered' || s === 'partial_delivery') return 'delivered'
  if (s === 'assigned_for_delivery') return 'out_for_delivery'
  if (s === 'delivery_failed' || s === 'on_hold') return 'attempt_failed'
  if (s.includes('return')) return 'returned'
  if (s.includes('cancel')) return 'cancelled'
  if (s === 'pending' || s === 'order_created' || s === 'pickup_requested') return 'booked'
  return 'moving'
}

export function pathao(creds: PathaoCredentials, test: boolean): CourierPlug {
  const base = test ? 'https://courier-api-sandbox.pathao.com' : 'https://api-hermes.pathao.com'
  const token = async () => {
    const key = `${base} ${creds.clientId} ${creds.username}`
    const saved = pathaoTokens.get(key)
    if (saved && saved.until > Date.now()) return saved.token
    const request = HttpClientRequest.post(`${base}/aladdin/api/v1/issue-token`).pipe(
      HttpClientRequest.bodyJsonUnsafe({
        client_id: creds.clientId,
        client_secret: creds.clientSecret,
        username: creds.username,
        password: creds.password,
        grant_type: 'password',
      }),
    )
    const body = await runCourier(call('Pathao', request, PathaoToken).pipe(retryCall('safe')))
    const seconds = Number(body.expires_in)
    // Kept for its life less a minute, or an hour when Pathao doesn't say.
    const life = Number.isFinite(seconds) && seconds > 120 ? (seconds - 60) * 1000 : 3_600_000
    pathaoTokens.set(key, { token: body.access_token, until: Date.now() + life })
    return body.access_token
  }
  const authed = async (request: HttpClientRequest.HttpClientRequest) =>
    request.pipe(HttpClientRequest.setHeader('authorization', `Bearer ${await token()}`))
  const list = async <F extends string, N extends string>(path: string, id: F, name: N) => {
    const body = await runCourier(
      call('Pathao', await authed(HttpClientRequest.get(`${base}${path}`)), PathaoList(id, name)).pipe(
        retryCall('safe'),
      ),
    )
    return body.data.data.map((row) => {
      const r = row as unknown as Record<string, string | number>
      return { id: String(r[id]), name: String(r[name]) }
    })
  }
  return {
    id: 'pathao',
    async book(b) {
      const area = b.area ?? {}
      const request = await authed(
        HttpClientRequest.post(`${base}/aladdin/api/v1/orders`).pipe(
          HttpClientRequest.bodyJsonUnsafe({
            store_id: Number(creds.storeId),
            merchant_order_id: b.reference,
            recipient_name: b.name,
            recipient_phone: phoneFor(b, 'Pathao'),
            recipient_address: [b.address, b.city].filter(Boolean).join(', '),
            // Optional: Pathao works the area out from the address when these are left out (never sent empty).
            ...(area.cityId ? { recipient_city: Number(area.cityId) } : {}),
            ...(area.zoneId ? { recipient_zone: Number(area.zoneId) } : {}),
            ...(area.areaId ? { recipient_area: Number(area.areaId) } : {}),
            delivery_type: 48, // normal delivery
            item_type: 2, // parcel
            ...(b.note ? { special_instruction: b.note.slice(0, 250) } : {}),
            item_quantity: b.items,
            item_weight: Math.min(10, Math.max(0.5, b.weightKg)),
            amount_to_collect: Math.round(b.cashToCollect),
            item_description: b.description.slice(0, 250),
          }),
        ),
      )
      const body = await runCourier(call('Pathao', request, PathaoOrder))
      const fee = Number(body.data.delivery_fee)
      return {
        trackingNumber: body.data.consignment_id,
        status: body.data.order_status,
        ...(Number.isFinite(fee) ? { fee } : {}),
      }
    },
    async track(trackingNumber) {
      const request = await authed(
        HttpClientRequest.get(`${base}/aladdin/api/v1/orders/${encodeURIComponent(trackingNumber)}/info`),
      )
      const body = await runCourier(call('Pathao', request, PathaoInfo).pipe(retryCall('safe')))
      const status = body.data.order_status
      return { status, stage: pathaoStage(body.data.order_status_slug ?? status.replace(/ /g, '_')) }
    },
    // Pathao's price plan for a parcel to this city and zone (its docs: /aladdin/api/v1/merchant/price-plan).
    async quote(b) {
      if (!b.area?.cityId || !b.area.zoneId) return null
      const request = await authed(
        HttpClientRequest.post(`${base}/aladdin/api/v1/merchant/price-plan`).pipe(
          HttpClientRequest.bodyJsonUnsafe({
            store_id: Number(creds.storeId),
            item_type: 2,
            delivery_type: 48,
            item_weight: Math.min(10, Math.max(0.5, b.weightKg)),
            recipient_city: Number(b.area.cityId),
            recipient_zone: Number(b.area.zoneId),
          }),
        ),
      )
      const body = await runCourier(call('Pathao', request, PathaoPrice).pipe(retryCall('safe')))
      const price = Number(body.data.final_price)
      return Number.isFinite(price) ? price : null
    },
    async areas(level, parentId) {
      if (level === 'city') return list('/aladdin/api/v1/city-list', 'city_id', 'city_name')
      if (!parentId) throw new CourierError(`Pick the ${level === 'zone' ? 'city' : 'zone'} first.`)
      if (level === 'zone')
        return list(`/aladdin/api/v1/cities/${encodeURIComponent(parentId)}/zone-list`, 'zone_id', 'zone_name')
      return list(`/aladdin/api/v1/zones/${encodeURIComponent(parentId)}/area-list`, 'area_id', 'area_name')
    },
  }
}

// --- Steadfast (Bangladesh) ------------------------------------------------------------------------

export type SteadfastCredentials = { apiKey: string; secretKey: string }

// Steadfast answers 200 with its own status inside: 200 for done, 400 with field errors.
const SteadfastOrder = Schema.Struct({
  status: Schema.Number,
  consignment: Schema.optional(
    Schema.Struct({ consignment_id: Schema.Unknown, status: Schema.optional(Schema.String) }),
  ),
  errors: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
  message: Schema.optional(Schema.String),
})
const SteadfastStatus = Schema.Struct({ status: Schema.Unknown, delivery_status: Schema.optional(Schema.String) })

export function steadfastStage(status: string): CourierStage {
  const s = status.toLowerCase()
  if (s.includes('delivered')) return 'delivered'
  if (s === 'hold') return 'attempt_failed'
  if (s.includes('cancel')) return 'returned'
  if (s === 'pending' || s === 'in_review') return 'booked'
  return 'moving'
}

export function steadfast(creds: SteadfastCredentials): CourierPlug {
  const base = 'https://portal.packzy.com/api/v1'
  const auth = (request: HttpClientRequest.HttpClientRequest) =>
    request.pipe(
      HttpClientRequest.setHeader('api-key', creds.apiKey),
      HttpClientRequest.setHeader('secret-key', creds.secretKey),
    )
  return {
    id: 'steadfast',
    async book(b) {
      const request = auth(
        HttpClientRequest.post(`${base}/create_order`).pipe(
          HttpClientRequest.bodyJsonUnsafe({
            invoice: b.reference,
            recipient_name: b.name,
            recipient_phone: phoneFor(b, 'Steadfast'),
            recipient_address: [b.address, b.city].filter(Boolean).join(', '),
            cod_amount: Math.round(b.cashToCollect),
            ...(b.note ? { note: b.note } : {}),
          }),
        ),
      )
      const body = await runCourier(call('Steadfast', request, SteadfastOrder))
      const id = body.consignment?.consignment_id
      if (body.status !== 200 || id === undefined || id === null) {
        throw new CourierError(`Steadfast: ${firstError(body.errors) || body.message || 'the booking was refused'}`)
      }
      return { trackingNumber: String(id), status: body.consignment?.status ?? 'in_review' }
    },
    async track(trackingNumber) {
      const request = auth(HttpClientRequest.get(`${base}/status_by_cid/${encodeURIComponent(trackingNumber)}`))
      const body = await runCourier(call('Steadfast', request, SteadfastStatus).pipe(retryCall('safe')))
      if (String(body.status) !== '200' || !body.delivery_status) {
        throw new CourierError('Steadfast couldn’t find that delivery.')
      }
      return { status: body.delivery_status, stage: steadfastStage(body.delivery_status) }
    },
  }
}

// --- Nepal Can Move (Nepal) ------------------------------------------------------------------------

export type NcmCredentials = { token: string; pickupBranch: string }

const NcmCreated = Schema.Struct({ orderid: Schema.Unknown })
const NcmOrder = Schema.Struct({
  last_delivery_status: Schema.optional(Schema.NullOr(Schema.String)),
  // Undocumented, but NCM's own plugin reads it: the order is a return to the shop. Sent as "True"/"False".
  vendor_return: Schema.optional(Schema.Unknown),
})

/**
 * NCM's statuses (no public list: its webhook guide and production reports). A return reads "RTV Delivered", or
 * plain "Delivered" on an order that is a return to the shop (`vendorReturn`); "Returned to Warehouse" is NCM holding
 * a parcel it couldn't deliver, which it can still send out again.
 */
export function ncmStage(status: string, vendorReturn = false): CourierStage {
  const s = status.toLowerCase().replace(/[_-]/g, ' ').replace(/\s+/g, ' ').trim()
  if (s === 'rtv delivered') return 'returned'
  if (s === 'delivered') return vendorReturn ? 'returned' : 'delivered'
  if (s.includes('cancel')) return 'cancelled'
  if (s === 'returned to warehouse' || s === 'delivery attempted') return 'attempt_failed'
  // On its way back to the shop: nothing left to deliver.
  if (s === 'order marked return' || s.endsWith('to vendor') || /^(dispatched to|arrived at) return\b/.test(s))
    return 'returned'
  if (s === 'sent for delivery' || s === 'out for delivery') return 'out_for_delivery'
  if (['pickup order created', 'drop off order created', 'order created', 'sent for pickup', 'pending'].includes(s))
    return 'booked'
  return 'moving'
}

/** Branch names from NCM's list, which comes as names or objects with a name. */
const branchNames = (data: unknown): string[] => {
  const rows = Array.isArray(data)
    ? data
    : Array.isArray((data as { data?: unknown })?.data)
      ? (data as { data: unknown[] }).data
      : []
  return rows
    .map((r) =>
      typeof r === 'string'
        ? r
        : typeof (r as { name?: unknown })?.name === 'string'
          ? (r as { name: string }).name
          : '',
    )
    .filter(Boolean)
}

export function ncm(creds: NcmCredentials, test: boolean): CourierPlug {
  const base = test ? 'https://demo.nepalcanmove.com' : 'https://portal.nepalcanmove.com'
  const auth = (request: HttpClientRequest.HttpClientRequest) =>
    request.pipe(
      HttpClientRequest.setHeader('authorization', `Token ${creds.token}`),
      HttpClientRequest.setHeader('accept', 'application/json'),
    )
  return {
    id: 'ncm',
    async book(b) {
      const branch = b.area?.branch?.trim()
      if (!branch) throw new CourierError('Nepal Can Move needs the branch nearest the customer: look it up first.')
      const request = auth(
        HttpClientRequest.post(`${base}/api/v1/order/create`).pipe(
          HttpClientRequest.bodyJsonUnsafe({
            name: b.name,
            phone: phoneFor(b, 'Nepal Can Move'),
            cod_charge: b.cashToCollect.toFixed(2),
            address: [b.address, b.city].filter(Boolean).join(', '),
            fbranch: creds.pickupBranch,
            branch,
            package: b.description.slice(0, 250),
            vref_id: b.reference,
            ...(b.note ? { instruction: b.note } : {}),
            delivery_type: 'Door2Door',
            weight: String(Math.max(1, Math.round(b.weightKg))),
          }),
        ),
      )
      const body = await runCourier(call('Nepal Can Move', request, NcmCreated))
      if (body.orderid === undefined || body.orderid === null)
        throw new CourierError('Nepal Can Move didn’t send an order id.')
      return { trackingNumber: String(body.orderid), status: 'Pickup Order Created' }
    },
    async track(trackingNumber) {
      const request = auth(HttpClientRequest.get(`${base}/api/v1/order?id=${encodeURIComponent(trackingNumber)}`))
      const body = await runCourier(call('Nepal Can Move', request, NcmOrder).pipe(retryCall('safe')))
      const status = body.last_delivery_status ?? 'Pickup Order Created'
      return { status, stage: ncmStage(status, String(body.vendor_return).toLowerCase() === 'true') }
    },
    // Door-to-door rate from the shop's pickup branch to the customer's (its docs: /api/v1/shipping-rate).
    async quote(b) {
      const branch = b.area?.branch?.trim()
      if (!branch) return null
      const query = new URLSearchParams({ creation: creds.pickupBranch, destination: branch, type: 'Pickup/Collect' })
      const request = auth(HttpClientRequest.get(`${base}/api/v1/shipping-rate?${query}`))
      const body = await runCourier(call('Nepal Can Move', request, NcmRate).pipe(retryCall('safe')))
      const price = Number(body.charge ?? body.delivery_charge)
      return Number.isFinite(price) ? price : null
    },
    async areas() {
      const request = auth(HttpClientRequest.get(`${base}/api/v2/branches`))
      const data = await runCourier(call('Nepal Can Move', request, Schema.Unknown).pipe(retryCall('safe')))
      return branchNames(data).map((name) => ({ id: name, name }))
    },
  }
}

// --- RedX (Bangladesh) -----------------------------------------------------------------------------

/** `pickupAreaId`: the shop's own area, only for prices (RedX's charge calculator needs where it's picked up). */
export type RedxCredentials = { token: string; pickupAreaId?: string }

const RedxCreated = Schema.Struct({ tracking_id: Schema.String })
const RedxCharge = Schema.Struct({ deliveryCharge: Schema.Unknown, codCharge: Schema.optional(Schema.Unknown) })
const RedxInfo = Schema.Struct({ parcel: Schema.Struct({ status: Schema.String }) })
const RedxAreas = Schema.Struct({
  areas: Schema.Array(
    Schema.Struct({ id: Schema.Number, name: Schema.String, post_code: Schema.optional(Schema.Unknown) }),
  ),
})

export function redxStage(status: string): CourierStage {
  const s = status.toLowerCase()
  if (s.includes('delivered') && !s.includes('undelivered')) return 'delivered'
  // On hold with the rider: not reachable or put off; it goes out again.
  if (s === 'agent-hold') return 'attempt_failed'
  if (s === 'delivery-in-progress') return 'out_for_delivery'
  if (s.includes('return')) return 'returned'
  if (s.includes('cancel')) return 'cancelled'
  if (s === 'pickup-pending' || s === 'ready-for-pickup') return 'booked'
  return 'moving'
}

export function redx(creds: RedxCredentials, test: boolean): CourierPlug {
  const base = test ? 'https://sandbox.redx.com.bd/v1.0.0-beta' : 'https://openapi.redx.com.bd/v1.0.0-beta'
  const auth = (request: HttpClientRequest.HttpClientRequest) =>
    request.pipe(HttpClientRequest.setHeader('api-access-token', `Bearer ${creds.token}`))
  return {
    id: 'redx',
    // RedX's charge calculator: delivery plus cash-collection charge, from the shop's area to the customer's.
    async quote(b) {
      if (!creds.pickupAreaId || !b.area?.areaId) return null
      const query = new URLSearchParams({
        delivery_area_id: b.area.areaId,
        pickup_area_id: creds.pickupAreaId,
        cash_collection_amount: String(Math.round(b.cashToCollect)),
        weight: String(Math.round(b.weightKg * 1000)),
      })
      const request = auth(HttpClientRequest.get(`${base}/charge/charge_calculator?${query}`))
      const body = await runCourier(call('RedX', request, RedxCharge).pipe(retryCall('safe')))
      const price = Number(body.deliveryCharge) + Number(body.codCharge ?? 0)
      return Number.isFinite(price) ? price : null
    },
    async book(b) {
      const areaId = b.area?.areaId
      if (!areaId || !b.area?.areaName) throw new CourierError('RedX needs the delivery area: look it up first.')
      const request = auth(
        HttpClientRequest.post(`${base}/parcel`).pipe(
          HttpClientRequest.bodyJsonUnsafe({
            customer_name: b.name,
            customer_phone: phoneFor(b, 'RedX'),
            delivery_area: b.area.areaName,
            delivery_area_id: Number(areaId),
            customer_address: [b.address, b.city].filter(Boolean).join(', '),
            merchant_invoice_id: b.reference,
            cash_collection_amount: String(Math.round(b.cashToCollect)),
            // In grams, as RedX's parcel details show it.
            parcel_weight: Math.max(1, Math.round(b.weightKg * 1000)),
            value: String(Math.round(b.value ?? b.cashToCollect)),
            ...(b.note ? { instruction: b.note } : {}),
          }),
        ),
      )
      const body = await runCourier(call('RedX', request, RedxCreated))
      return { trackingNumber: body.tracking_id, status: 'pickup-pending' }
    },
    async track(trackingNumber) {
      const request = auth(HttpClientRequest.get(`${base}/parcel/info/${encodeURIComponent(trackingNumber)}`))
      const body = await runCourier(call('RedX', request, RedxInfo).pipe(retryCall('safe')))
      return { status: body.parcel.status, stage: redxStage(body.parcel.status) }
    },
    async areas() {
      const body = await runCourier(
        call('RedX', auth(HttpClientRequest.get(`${base}/areas`)), RedxAreas).pipe(retryCall('safe')),
      )
      return body.areas.map((a) => ({ id: String(a.id), name: a.post_code ? `${a.name} (${a.post_code})` : a.name }))
    },
  }
}

// --- Shiprocket (India) ----------------------------------------------------------------------------

/** `pickupPostcode`: the pickup address's PIN code, only for prices (serviceability needs where it starts). */
export type ShiprocketCredentials = { email: string; password: string; pickupLocation: string; pickupPostcode?: string }

// The login answers with the JWT as `token`, valid for 10 days (Shiprocket's API docs).
const ShiprocketToken = Schema.Struct({ token: Schema.String })
const ShiprocketShipped = Schema.Struct({
  status: Schema.optional(Schema.Unknown),
  payload: Schema.optional(
    Schema.Struct({
      awb_code: Schema.optional(Schema.NullOr(Schema.Unknown)),
      courier_name: Schema.optional(Schema.NullOr(Schema.String)),
      shipment_id: Schema.optional(Schema.NullOr(Schema.Unknown)),
      label_url: Schema.optional(Schema.NullOr(Schema.String)),
    }),
  ),
  message: Schema.optional(Schema.String),
})
const ShiprocketTrack = Schema.Struct({
  tracking_data: Schema.Struct({
    shipment_track: Schema.optional(Schema.Array(Schema.Struct({ current_status: Schema.optional(Schema.String) }))),
    track_url: Schema.optional(Schema.String),
  }),
})

// generate/label answers with the PDF's link (Shiprocket's API helpsheet).
const ShiprocketLabel = Schema.Struct({ label_url: Schema.optional(Schema.NullOr(Schema.String)) })

const shiprocketTokens = new Map<string, { token: string; until: number }>()

export function shiprocketStage(status: string): CourierStage {
  const s = status.toLowerCase()
  // RTO (return to origin, after delivery failed) is checked before delivered: "RTO Delivered" is the parcel back at
  // the shop. A customer's own return is a separate Shiprocket order with its own AWB, so its "Return …" statuses
  // never reach this shipment's tracking.
  if (s.includes('rto') || s.includes('reached_back')) return 'returned'
  // NDR: the attempt failed and Shiprocket still has it.
  if (s.includes('undelivered') || s.includes('issue_related_to_the_recipient')) return 'attempt_failed'
  if (s.includes('out for delivery')) return 'out_for_delivery'
  if (s.includes('delivered')) return 'delivered'
  if (s.includes('cancel')) return 'cancelled'
  if (s.includes('awb assigned') || s.includes('pickup')) return 'booked'
  return 'moving'
}

const ShiprocketRates = Schema.Struct({
  data: Schema.optional(
    Schema.Struct({
      available_courier_companies: Schema.optional(Schema.Array(Schema.Struct({ freight_charge: Schema.Unknown }))),
    }),
  ),
})

export function shiprocket(creds: ShiprocketCredentials): CourierPlug {
  const base = 'https://apiv2.shiprocket.in/v1/external'
  const token = async () => {
    const saved = shiprocketTokens.get(creds.email)
    if (saved && saved.until > Date.now()) return saved.token
    const request = HttpClientRequest.post(`${base}/auth/login`).pipe(
      HttpClientRequest.bodyJsonUnsafe({ email: creds.email, password: creds.password }),
    )
    const body = await runCourier(call('Shiprocket', request, ShiprocketToken).pipe(retryCall('safe')))
    // 10 days, renewed a day early.
    shiprocketTokens.set(creds.email, { token: body.token, until: Date.now() + 9 * 86_400_000 })
    return body.token
  }
  const authed = async (request: HttpClientRequest.HttpClientRequest) =>
    request.pipe(HttpClientRequest.setHeader('authorization', `Bearer ${await token()}`))
  /** The label Shiprocket made for a shipment, when the booking's answer didn't carry it; never fails a booking. */
  const label = async (shipmentId: unknown) => {
    if (shipmentId === undefined || shipmentId === null || shipmentId === '') return undefined
    try {
      const request = await authed(
        HttpClientRequest.post(`${base}/courier/generate/label`).pipe(
          HttpClientRequest.bodyJsonUnsafe({ shipment_id: [shipmentId] }),
        ),
      )
      const body = await runCourier(call('Shiprocket', request, ShiprocketLabel).pipe(retryCall('safe')))
      return body.label_url || undefined
    } catch {
      return undefined
    }
  }
  return {
    id: 'shiprocket',
    // The cheapest of the couriers Shiprocket offers between the two PIN codes (serviceability's freight charge).
    async quote(b) {
      if (!creds.pickupPostcode || !b.postcode) return null
      const query = new URLSearchParams({
        pickup_postcode: creds.pickupPostcode,
        delivery_postcode: b.postcode,
        weight: String(b.weightKg),
        cod: b.cashToCollect > 0 ? '1' : '0',
      })
      const request = await authed(HttpClientRequest.get(`${base}/courier/serviceability/?${query}`))
      const body = await runCourier(call('Shiprocket', request, ShiprocketRates).pipe(retryCall('safe')))
      const rates = (body.data?.available_courier_companies ?? [])
        .map((c) => Number(c.freight_charge))
        .filter(Number.isFinite)
      return rates.length ? Math.min(...rates) : null
    },
    async book(b) {
      if (!b.postcode || !b.state) throw new CourierError('Shiprocket needs the PIN code and state of the address.')
      // The 10-digit number, without the 0 Indians dial at home (Shiprocket's examples: 9999998899).
      const phone = phoneFor(b, 'Shiprocket').replace(/^0/, '')
      const total = b.value ?? b.cashToCollect
      const request = await authed(
        // One call: makes the order, assigns a courier, asks for pickup and makes the label.
        HttpClientRequest.post(`${base}/shipments/create/forward-shipment`).pipe(
          HttpClientRequest.bodyJsonUnsafe({
            order_id: b.reference,
            order_date: new Date().toISOString().slice(0, 10),
            billing_customer_name: b.name,
            billing_address: b.address,
            billing_city: b.city ?? '',
            billing_state: b.state,
            billing_country: 'India',
            billing_pincode: b.postcode,
            billing_phone: phone,
            shipping_is_billing: true,
            order_items: [{ name: b.description.slice(0, 250), sku: b.reference, units: 1, selling_price: total }],
            payment_method: b.cashToCollect > 0 ? 'COD' : 'Prepaid',
            sub_total: total,
            weight: Math.max(0.1, b.weightKg),
            length: 10,
            breadth: 10,
            height: 10,
            pickup_location: creds.pickupLocation,
          }),
        ),
      )
      const body = await runCourier(call('Shiprocket', request, ShiprocketShipped))
      const awb = body.payload?.awb_code
      if (awb === undefined || awb === null || awb === '') {
        throw new CourierError(`Shiprocket: ${body.message ?? 'no courier could take this order'}`)
      }
      return {
        trackingNumber: String(awb),
        status: `AWB Assigned${body.payload?.courier_name ? ` (${body.payload.courier_name})` : ''}`,
        labelUrl: body.payload?.label_url || (await label(body.payload?.shipment_id)),
      }
    },
    async track(trackingNumber) {
      const request = await authed(
        HttpClientRequest.get(`${base}/courier/track/awb/${encodeURIComponent(trackingNumber)}`),
      )
      const body = await runCourier(call('Shiprocket', request, ShiprocketTrack).pipe(retryCall('safe')))
      const status = body.tracking_data.shipment_track?.[0]?.current_status ?? 'AWB Assigned'
      return { status, stage: shiprocketStage(status) }
    },
  }
}

/** A plug for a courier with the owner's saved keys. */
export function courierPlug(id: CourierId, creds: Record<string, string>, test: boolean): CourierPlug {
  if (id === 'pathao') return pathao(creds as PathaoCredentials, test)
  if (id === 'steadfast') return steadfast(creds as SteadfastCredentials)
  if (id === 'redx') return redx(creds as RedxCredentials, test)
  if (id === 'shiprocket') return shiprocket(creds as ShiprocketCredentials)
  return ncm(creds as NcmCredentials, test)
}
