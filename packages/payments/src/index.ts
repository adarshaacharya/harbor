import { createHmac, randomUUID } from 'node:crypto'
import { type CallProblem, decodeBody, fetchLayer, retryCall, send, statusProblem } from '@harbor/http'
import { countryPack } from '@harbor/shared'
import { Effect, ManagedRuntime, Schema } from 'effect'
import { type HttpClient, HttpClientRequest } from 'effect/http'

/**
 * Payment providers as small plugins: each starts a payment for an amount and later confirms it by asking
 * the provider's own status API. A browser redirect alone never marks anything paid.
 */
export const PAYMENT_PROVIDERS = [
  'khalti',
  'esewa',
  'stripe',
  'paypal',
  'mollie',
  'razorpay',
  'paystack',
  'flutterwave',
  'xendit',
] as const
export type PaymentProviderId = (typeof PAYMENT_PROVIDERS)[number]

/**
 * Where shops can open an account with each provider; null = most of the world. Settings shows a shop the
 * ones for its country first. Shops anywhere can also use their own QR code or bank details (payment methods).
 */
export const PROVIDER_COUNTRIES: Record<PaymentProviderId, readonly string[] | null> = {
  khalti: ['NP'],
  esewa: ['NP'],
  stripe: null,
  paypal: null,
  // Mollie: businesses in the EEA, Switzerland and the UK (help.mollie.com/hc/en-us/articles/115002116105).
  mollie: [
    ...['AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT'],
    ...['LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE', 'IS', 'LI', 'NO', 'CH', 'GB'],
  ],
  razorpay: ['IN'],
  // Paystack's own API lists these currencies: NGN, GHS, KES, ZAR (and USD).
  paystack: ['NG', 'GH', 'KE', 'ZA'],
  // Flutterwave's African countries from its developer docs.
  flutterwave: ['NG', 'GH', 'KE', 'UG', 'TZ', 'ZA', 'CM', 'CI', 'SL', 'SN', 'RW'],
  xendit: ['ID', 'PH', 'VN', 'TH', 'SG', 'MY'],
}

/** The countries above by name, for providers that serve a whole region. */
export const PROVIDER_REGIONS: Partial<Record<PaymentProviderId, string>> = {
  mollie: 'Europe',
  flutterwave: 'Africa',
  xendit: 'Southeast Asia',
}

/** A country's pack (see country-packs.ts) with only the payment providers that serve that country. */
export function countryPackFor(country: string | null | undefined) {
  const pack = countryPack(country)
  const code = country?.toUpperCase() ?? ''
  const serves = (id: string) => {
    const where = PROVIDER_COUNTRIES[id as PaymentProviderId]
    return where !== undefined && (where === null || where.includes(code))
  }
  return { ...pack, payments: pack.payments.filter(serves) }
}

export type ProviderCredentials = {
  khalti: { secretKey: string }
  esewa: { productCode: string; secretKey: string }
  stripe: { secretKey: string }
  /** Mollie's test or live API key; the key itself decides which. */
  mollie: { secretKey: string }
  razorpay: { keyId: string; secretKey: string }
  paypal: { clientId: string; secretKey: string }
  paystack: { secretKey: string }
  flutterwave: { secretKey: string }
  xendit: { secretKey: string }
}

export type StartInput = {
  /** Our own reference, unique per attempt. */
  reference: string
  amount: number
  currency: string
  description: string
  customer?: { name?: string | null; phone?: string | null; email?: string | null }
  /** The shop's country (ISO code), for providers that ask for it. */
  country?: string | null
  /** Where the provider sends the buyer back; {reference} is filled by each provider as needed. */
  returnUrl: string
  cancelUrl: string
  websiteUrl: string
}

/** Either a link to send the buyer to, or a form the browser must post (eSewa). */
export type Started =
  | { kind: 'redirect'; url: string; providerRef: string }
  | { kind: 'form'; action: string; fields: Record<string, string>; providerRef: string }

export type Confirmation = { paid: boolean; status: string; providerRef: string; transactionId?: string }

export class PaymentError extends Error {}

export interface PaymentProvider<Id extends PaymentProviderId = PaymentProviderId> {
  id: Id
  label: string
  /** Currencies it can charge; null = any. */
  currencies: readonly string[] | null
  /** Refuses to start without the customer's email (the payment page asks for it). */
  needsEmail?: boolean
  start(input: StartInput): Promise<Started>
  /** `query` is what the provider appended to the return URL. */
  confirm(input: { providerRef: string; amount: number; query: Record<string, string> }): Promise<Confirmation>
}

/** What providers send with an error: Khalti's detail (or a lookup's status), eSewa's error_message, Stripe's error. */
const ErrorReply = Schema.Struct({
  status: Schema.optional(Schema.String),
  detail: Schema.optional(Schema.String),
  error_message: Schema.optional(Schema.String),
  message: Schema.optional(Schema.String),
  error: Schema.optional(Schema.Struct({ message: Schema.optional(Schema.String) })),
})

/**
 * One call to a provider: a time limit, its answer checked against `schema`, and its own words when it refuses
 * ("Khalti: Invalid token").
 */
const call = <S extends Schema.Top>(name: string, request: HttpClientRequest.HttpClientRequest, schema: S) =>
  Effect.gen(function* () {
    const res = yield* send(request, { name })
    if (res.status >= 400) {
      const reply = yield* decodeBody(res, ErrorReply, '').pipe(Effect.orElseSucceed(() => null))
      const reason = reply?.error?.message ?? reply?.message ?? reply?.status ?? reply?.detail ?? reply?.error_message
      return yield* statusProblem(res.status, `${name}: ${reason ?? `request failed (${res.status})`}`)
    }
    return yield* decodeBody(res, schema, `${name} answered in a way we didn’t expect.`)
  })

const runtime = ManagedRuntime.make(fetchLayer())

/** Runs a provider call for the rest of the app: its result, or a PaymentError with what went wrong. */
const runPayment = <A>(effect: Effect.Effect<A, CallProblem, HttpClient.HttpClient>) =>
  runtime.runPromise(effect.pipe(Effect.mapError((p) => new PaymentError(p.message))))

// --- Khalti (ePayment v2) ------------------------------------------------------------------------

const KhaltiStarted = Schema.Struct({ pidx: Schema.String, payment_url: Schema.String })
const KhaltiLookup = Schema.Struct({
  status: Schema.String,
  transaction_id: Schema.optional(Schema.NullOr(Schema.String)),
})

export function khalti(creds: ProviderCredentials['khalti'], test: boolean): PaymentProvider<'khalti'> {
  const base = test ? 'https://dev.khalti.com/api/v2' : 'https://khalti.com/api/v2'
  const post = (path: string, body: unknown) =>
    HttpClientRequest.post(`${base}${path}`).pipe(
      HttpClientRequest.setHeader('authorization', `Key ${creds.secretKey}`),
      HttpClientRequest.bodyJsonUnsafe(body),
    )
  return {
    id: 'khalti',
    label: 'Khalti',
    currencies: ['NPR'],
    async start(input) {
      const paisa = Math.round(input.amount * 100)
      if (paisa < 1000) throw new PaymentError('Khalti needs at least NPR 10')
      const request = post('/epayment/initiate/', {
        return_url: input.returnUrl,
        website_url: input.websiteUrl,
        amount: paisa,
        purchase_order_id: input.reference,
        purchase_order_name: input.description.slice(0, 100),
        customer_info: {
          name: input.customer?.name ?? undefined,
          phone: input.customer?.phone ?? undefined,
          email: input.customer?.email ?? undefined,
        },
      })
      // A new payment each time it runs, so it's only sent again when Khalti said it didn't run it.
      const body = await runPayment(call('Khalti', request, KhaltiStarted).pipe(retryCall('once')))
      return { kind: 'redirect', url: body.payment_url, providerRef: body.pidx }
    },
    async confirm({ providerRef }) {
      const body = await runPayment(
        call('Khalti', post('/epayment/lookup/', { pidx: providerRef }), KhaltiLookup).pipe(
          retryCall('safe'),
          // Expired and canceled payments come back as HTTP 400; a server error stays an error, not "unpaid".
          Effect.catchIf(
            (p) => p.status !== undefined && p.status < 500 && p.status !== 429,
            (p) => Effect.succeed({ status: p.message, transaction_id: null }),
          ),
        ),
      )
      return {
        paid: body.status === 'Completed',
        status: body.status,
        providerRef,
        transactionId: body.transaction_id ?? undefined,
      }
    },
  }
}

// --- eSewa (ePay v2) -----------------------------------------------------------------------------

const EsewaStatus = Schema.Struct({ status: Schema.String, ref_id: Schema.optional(Schema.NullOr(Schema.String)) })

const money = (amount: number) => (Number.isInteger(amount) ? String(amount) : amount.toFixed(2))

export function esewa(creds: ProviderCredentials['esewa'], test: boolean): PaymentProvider<'esewa'> {
  const formUrl = test
    ? 'https://rc-epay.esewa.com.np/api/epay/main/v2/form'
    : 'https://epay.esewa.com.np/api/epay/main/v2/form'
  const statusUrl = test
    ? 'https://rc.esewa.com.np/api/epay/transaction/status/'
    : 'https://epay.esewa.com.np/api/epay/transaction/status/'
  const sign = (message: string) => createHmac('sha256', creds.secretKey).update(message).digest('base64')
  return {
    id: 'esewa',
    label: 'eSewa',
    currencies: ['NPR'],
    async start(input) {
      const uuid = `${input.reference}-${randomUUID().slice(0, 8)}`
      const total = money(input.amount)
      const fields = {
        amount: total,
        tax_amount: '0',
        total_amount: total,
        transaction_uuid: uuid,
        product_code: creds.productCode,
        product_service_charge: '0',
        product_delivery_charge: '0',
        success_url: input.returnUrl,
        failure_url: input.cancelUrl,
        signed_field_names: 'total_amount,transaction_uuid,product_code',
        signature: sign(`total_amount=${total},transaction_uuid=${uuid},product_code=${creds.productCode}`),
      }
      return { kind: 'form', action: formUrl, fields, providerRef: uuid }
    },
    async confirm({ providerRef, amount }) {
      const url = `${statusUrl}?product_code=${encodeURIComponent(creds.productCode)}&total_amount=${money(amount)}&transaction_uuid=${encodeURIComponent(providerRef)}`
      const body = await runPayment(call('eSewa', HttpClientRequest.get(url), EsewaStatus).pipe(retryCall('safe')))
      return {
        paid: body.status === 'COMPLETE',
        status: body.status,
        providerRef,
        transactionId: body.ref_id ?? undefined,
      }
    },
  }
}

// --- Stripe (Checkout) ---------------------------------------------------------------------------

// Stripe takes these in whole units; everything else in the smallest unit (cents).
const ZERO_DECIMAL = new Set([
  'BIF',
  'CLP',
  'DJF',
  'GNF',
  'JPY',
  'KMF',
  'KRW',
  'MGA',
  'PYG',
  'RWF',
  'UGX',
  'VND',
  'VUV',
  'XAF',
  'XOF',
  'XPF',
])

const StripeSession = Schema.Struct({ id: Schema.String, url: Schema.String })
const StripeStatus = Schema.Struct({
  payment_status: Schema.String,
  payment_intent: Schema.optional(Schema.NullOr(Schema.String)),
})

export function stripe(creds: ProviderCredentials['stripe']): PaymentProvider<'stripe'> {
  const auth = HttpClientRequest.setHeader('authorization', `Bearer ${creds.secretKey}`)
  return {
    id: 'stripe',
    label: 'Card (Stripe)',
    currencies: null,
    async start(input) {
      const currency = input.currency.toUpperCase()
      const unit = ZERO_DECIMAL.has(currency) ? Math.round(input.amount) : Math.round(input.amount * 100)
      const form = {
        mode: 'payment',
        'line_items[0][quantity]': '1',
        'line_items[0][price_data][currency]': currency.toLowerCase(),
        'line_items[0][price_data][unit_amount]': String(unit),
        'line_items[0][price_data][product_data][name]': input.description.slice(0, 250),
        success_url: `${input.returnUrl}${input.returnUrl.includes('?') ? '&' : '?'}session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: input.cancelUrl,
        client_reference_id: input.reference,
        ...(input.customer?.email ? { customer_email: input.customer.email } : {}),
      }
      const request = HttpClientRequest.post('https://api.stripe.com/v1/checkout/sessions').pipe(
        auth,
        // Stripe runs a request with the same key once, so this attempt is safe to send again.
        HttpClientRequest.setHeader('idempotency-key', `checkout-${input.reference}`),
        HttpClientRequest.bodyUrlParams(form),
      )
      const body = await runPayment(call('Stripe', request, StripeSession).pipe(retryCall('safe')))
      return { kind: 'redirect', url: body.url, providerRef: body.id }
    },
    async confirm({ providerRef }) {
      const request = HttpClientRequest.get(
        `https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(providerRef)}`,
      ).pipe(auth)
      const body = await runPayment(call('Stripe', request, StripeStatus).pipe(retryCall('safe')))
      return {
        paid: body.payment_status === 'paid',
        status: body.payment_status,
        providerRef,
        transactionId: body.payment_intent ?? undefined,
      }
    },
  }
}

/** How many decimals a currency has (JPY 0, USD 2, KWD 3), for providers that want amounts in minor units. */
const decimalsOf = (currency: string) =>
  new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2

// --- PayPal (Orders v2) ---------------------------------------------------------------------------

/** The 25 currencies PayPal takes (developer.paypal.com/api/rest/reference/currency-codes). */
const PAYPAL_CURRENCIES = [
  ...['AUD', 'BRL', 'CAD', 'CNY', 'CZK', 'DKK', 'EUR', 'HKD', 'HUF', 'ILS', 'JPY', 'MYR', 'MXN'],
  ...['TWD', 'NZD', 'NOK', 'PHP', 'PLN', 'GBP', 'RUB', 'SGD', 'SEK', 'CHF', 'THB', 'USD'],
] as const
/** PayPal refuses decimals for these. */
const PAYPAL_WHOLE = new Set(['HUF', 'JPY', 'TWD'])

const PaypalToken = Schema.Struct({ access_token: Schema.String, expires_in: Schema.Number })
const PaypalOrder = Schema.Struct({
  id: Schema.String,
  status: Schema.String,
  links: Schema.optional(Schema.Array(Schema.Struct({ href: Schema.String, rel: Schema.String }))),
  purchase_units: Schema.optional(
    Schema.Array(
      Schema.Struct({
        payments: Schema.optional(
          Schema.Struct({
            captures: Schema.optional(
              Schema.Array(
                Schema.Struct({
                  id: Schema.String,
                  status: Schema.String,
                  amount: Schema.Struct({ value: Schema.String, currency_code: Schema.String }),
                }),
              ),
            ),
          }),
        ),
      }),
    ),
  ),
})

/** Access tokens by app, reused until shortly before they expire (PayPal's last about 9 hours). */
const paypalTokens = new Map<string, { token: string; until: number }>()

export function paypal(creds: ProviderCredentials['paypal'], test: boolean): PaymentProvider<'paypal'> {
  const base = test ? 'https://api-m.sandbox.paypal.com' : 'https://api-m.paypal.com'
  const token = async () => {
    const key = `${base} ${creds.clientId}`
    const saved = paypalTokens.get(key)
    if (saved && saved.until > Date.now()) return saved.token
    const request = HttpClientRequest.post(`${base}/v1/oauth2/token`).pipe(
      HttpClientRequest.basicAuth(creds.clientId, creds.secretKey),
      HttpClientRequest.bodyUrlParams({ grant_type: 'client_credentials' }),
    )
    const body = await runPayment(call('PayPal', request, PaypalToken).pipe(retryCall('safe'))).catch((err) => {
      throw /\(401\)/.test(String(err.message)) ? new PaymentError('PayPal: check the client ID and secret.') : err
    })
    paypalTokens.set(key, { token: body.access_token, until: Date.now() + (body.expires_in - 120) * 1000 })
    return body.access_token
  }
  const authed = async (request: HttpClientRequest.HttpClientRequest, requestId?: string) => {
    const signed = request.pipe(HttpClientRequest.setHeader('authorization', `Bearer ${await token()}`))
    // The same PayPal-Request-Id makes PayPal answer a repeat with the first result, so these are safe to resend.
    return requestId ? signed.pipe(HttpClientRequest.setHeader('paypal-request-id', requestId)) : signed
  }
  const paidFor = (order: typeof PaypalOrder.Type, amount: number) =>
    (order.purchase_units ?? [])
      .flatMap((u) => u.payments?.captures ?? [])
      .filter((c) => c.status === 'COMPLETED')
      .reduce((sum, c) => sum + Number(c.amount.value), 0) >=
    amount - 0.005
  return {
    id: 'paypal',
    label: 'PayPal',
    currencies: PAYPAL_CURRENCIES,
    async start(input) {
      const currency = input.currency.toUpperCase()
      const request = await authed(
        HttpClientRequest.post(`${base}/v2/checkout/orders`).pipe(
          HttpClientRequest.bodyJsonUnsafe({
            intent: 'CAPTURE',
            purchase_units: [
              {
                invoice_id: input.reference,
                description: input.description.slice(0, 127),
                amount: { currency_code: currency, value: input.amount.toFixed(PAYPAL_WHOLE.has(currency) ? 0 : 2) },
              },
            ],
            payment_source: {
              paypal: {
                experience_context: {
                  user_action: 'PAY_NOW',
                  // The shop already has the delivery address from the chat.
                  shipping_preference: 'NO_SHIPPING',
                  return_url: input.returnUrl,
                  cancel_url: input.cancelUrl,
                },
              },
            },
          }),
        ),
        `order-${input.reference}`,
      )
      const body = await runPayment(call('PayPal', request, PaypalOrder).pipe(retryCall('safe')))
      const url = body.links?.find((l) => l.rel === 'payer-action' || l.rel === 'approve')?.href
      if (!url) throw new PaymentError('PayPal didn’t send a payment link.')
      return { kind: 'redirect', url, providerRef: body.id }
    },
    async confirm({ providerRef, amount }) {
      const path = `${base}/v2/checkout/orders/${encodeURIComponent(providerRef)}`
      let order = await runPayment(
        call('PayPal', await authed(HttpClientRequest.get(path)), PaypalOrder).pipe(retryCall('safe')),
      )
      // The buyer approved on PayPal; the money moves only once we capture it.
      if (order.status === 'APPROVED') {
        const capture = await authed(
          HttpClientRequest.post(`${path}/capture`).pipe(HttpClientRequest.bodyJsonUnsafe({})),
          `capture-${providerRef}`,
        )
        order = await runPayment(call('PayPal', capture, PaypalOrder).pipe(retryCall('safe')))
      }
      const paid = order.status === 'COMPLETED' && paidFor(order, amount)
      const captureId = order.purchase_units?.[0]?.payments?.captures?.[0]?.id
      return { paid, status: order.status, providerRef, transactionId: captureId }
    },
  }
}

// --- Mollie (Payments API v2) ---------------------------------------------------------------------

const MolliePayment = Schema.Struct({
  id: Schema.String,
  status: Schema.String,
  amount: Schema.Struct({ value: Schema.String, currency: Schema.String }),
  _links: Schema.optional(Schema.Struct({ checkout: Schema.optional(Schema.Struct({ href: Schema.String })) })),
})

export function mollie(creds: ProviderCredentials['mollie']): PaymentProvider<'mollie'> {
  const auth = HttpClientRequest.setHeader('authorization', `Bearer ${creds.secretKey}`)
  return {
    id: 'mollie',
    label: 'Mollie',
    currencies: null,
    async start(input) {
      const currency = input.currency.toUpperCase()
      const request = HttpClientRequest.post('https://api.mollie.com/v2/payments').pipe(
        auth,
        HttpClientRequest.bodyJsonUnsafe({
          // Mollie wants the exact amount as text with the currency's decimals: "10.00", or "1000" for JPY.
          amount: { currency, value: input.amount.toFixed(decimalsOf(currency)) },
          description: input.description.slice(0, 255),
          redirectUrl: input.returnUrl,
          cancelUrl: input.cancelUrl,
          metadata: { reference: input.reference },
        }),
      )
      // A second payment would be a second charge, so a failed start is never sent again.
      const body = await runPayment(call('Mollie', request, MolliePayment))
      const url = body._links?.checkout?.href
      if (!url) throw new PaymentError('Mollie didn’t send a checkout link.')
      return { kind: 'redirect', url, providerRef: body.id }
    },
    async confirm({ providerRef, amount }) {
      const request = HttpClientRequest.get(
        `https://api.mollie.com/v2/payments/${encodeURIComponent(providerRef)}`,
      ).pipe(auth)
      const body = await runPayment(call('Mollie', request, MolliePayment).pipe(retryCall('safe')))
      const full = Number(body.amount.value) >= amount - 0.005
      return { paid: body.status === 'paid' && full, status: body.status, providerRef, transactionId: body.id }
    },
  }
}

// --- Razorpay (Payment Links) ---------------------------------------------------------------------

const RazorpayLink = Schema.Struct({
  id: Schema.String,
  short_url: Schema.String,
  status: Schema.String,
  amount_paid: Schema.optional(Schema.Number),
  payments: Schema.optional(Schema.NullOr(Schema.Array(Schema.Struct({ payment_id: Schema.String })))),
})

export function razorpay(creds: ProviderCredentials['razorpay']): PaymentProvider<'razorpay'> {
  const auth = HttpClientRequest.basicAuth(creds.keyId, creds.secretKey)
  const minor = (amount: number, currency: string) => {
    const decimals = decimalsOf(currency)
    // Three-decimal currencies (KWD) must end in 0, per Razorpay.
    return decimals === 3 ? Math.round(amount * 100) * 10 : Math.round(amount * 10 ** decimals)
  }
  return {
    id: 'razorpay',
    label: 'Razorpay',
    currencies: null,
    async start(input) {
      const currency = input.currency.toUpperCase()
      const customer = input.customer
      const request = HttpClientRequest.post('https://api.razorpay.com/v1/payment_links/').pipe(
        auth,
        HttpClientRequest.bodyJsonUnsafe({
          amount: minor(input.amount, currency),
          currency,
          // Unique per link and at most 40 characters; a repeat is refused, so a start is never sent twice.
          reference_id: input.reference.slice(0, 40),
          description: input.description.slice(0, 2048),
          ...(customer?.name || customer?.phone || customer?.email
            ? {
                customer: {
                  ...(customer.name ? { name: customer.name } : {}),
                  ...(customer.phone ? { contact: customer.phone } : {}),
                  ...(customer.email ? { email: customer.email } : {}),
                },
              }
            : {}),
          // We send the link in the chat ourselves.
          notify: { sms: false, email: false },
          callback_url: input.returnUrl,
          callback_method: 'get',
        }),
      )
      const body = await runPayment(call('Razorpay', request, RazorpayLink))
      return { kind: 'redirect', url: body.short_url, providerRef: body.id }
    },
    async confirm({ providerRef }) {
      const request = HttpClientRequest.get(
        `https://api.razorpay.com/v1/payment_links/${encodeURIComponent(providerRef)}`,
      ).pipe(auth)
      const body = await runPayment(call('Razorpay', request, RazorpayLink).pipe(retryCall('safe')))
      return {
        // A part payment is not paid; the owner sees it as still owed.
        paid: body.status === 'paid',
        status: body.status,
        providerRef,
        transactionId: body.payments?.[0]?.payment_id,
      }
    },
  }
}

// --- Paystack (Transactions) -----------------------------------------------------------------------

const PaystackStarted = Schema.Struct({
  data: Schema.Struct({ authorization_url: Schema.String, reference: Schema.String }),
})
const PaystackVerified = Schema.Struct({
  data: Schema.Struct({ status: Schema.String, amount: Schema.Number, currency: Schema.String, id: Schema.Number }),
})

export function paystack(creds: ProviderCredentials['paystack']): PaymentProvider<'paystack'> {
  const auth = HttpClientRequest.setHeader('authorization', `Bearer ${creds.secretKey}`)
  return {
    id: 'paystack',
    label: 'Paystack',
    currencies: ['NGN', 'GHS', 'KES', 'ZAR', 'USD'],
    needsEmail: true,
    async start(input) {
      if (!input.customer?.email) throw new PaymentError('Paystack needs your email to send the receipt.')
      const currency = input.currency.toUpperCase()
      const request = HttpClientRequest.post('https://api.paystack.co/transaction/initialize').pipe(
        auth,
        HttpClientRequest.bodyJsonUnsafe({
          email: input.customer.email,
          // In the currency's smallest unit (kobo, pesewas, cents).
          amount: Math.round(input.amount * 10 ** decimalsOf(currency)),
          currency,
          // Only letters, numbers and - . = are allowed, and it must be unique: a repeat is refused.
          reference: input.reference.replace(/[^a-zA-Z0-9.=-]/g, '-'),
          callback_url: input.returnUrl,
        }),
      )
      const body = await runPayment(call('Paystack', request, PaystackStarted))
      return { kind: 'redirect', url: body.data.authorization_url, providerRef: body.data.reference }
    },
    async confirm({ providerRef, amount }) {
      const request = HttpClientRequest.get(
        `https://api.paystack.co/transaction/verify/${encodeURIComponent(providerRef)}`,
      ).pipe(auth)
      const body = await runPayment(call('Paystack', request, PaystackVerified).pipe(retryCall('safe')))
      const { status, currency } = body.data
      const full = body.data.amount >= Math.round(amount * 10 ** decimalsOf(currency))
      return { paid: status === 'success' && full, status, providerRef, transactionId: String(body.data.id) }
    },
  }
}

// --- Flutterwave (Standard, v3) --------------------------------------------------------------------

const FlutterwaveStarted = Schema.Struct({ data: Schema.Struct({ link: Schema.String }) })
const FlutterwaveVerified = Schema.Struct({
  data: Schema.NullOr(
    Schema.Struct({
      id: Schema.Number,
      tx_ref: Schema.String,
      status: Schema.String,
      amount: Schema.Number,
      currency: Schema.String,
    }),
  ),
})

export function flutterwave(creds: ProviderCredentials['flutterwave']): PaymentProvider<'flutterwave'> {
  const auth = HttpClientRequest.setHeader('authorization', `Bearer ${creds.secretKey}`)
  return {
    id: 'flutterwave',
    label: 'Flutterwave',
    currencies: null,
    needsEmail: true,
    async start(input) {
      if (!input.customer?.email) throw new PaymentError('Flutterwave needs your email to send the receipt.')
      const currency = input.currency.toUpperCase()
      const request = HttpClientRequest.post('https://api.flutterwave.com/v3/payments').pipe(
        auth,
        HttpClientRequest.bodyJsonUnsafe({
          tx_ref: input.reference,
          amount: input.amount,
          currency,
          redirect_url: input.returnUrl,
          customer: {
            email: input.customer.email,
            ...(input.customer.name ? { name: input.customer.name } : {}),
            ...(input.customer.phone ? { phonenumber: input.customer.phone } : {}),
          },
          customizations: { title: input.description.slice(0, 100) },
        }),
      )
      const body = await runPayment(call('Flutterwave', request, FlutterwaveStarted))
      // We look the payment up by our own reference later, so that is the one we keep.
      return { kind: 'redirect', url: body.data.link, providerRef: input.reference }
    },
    async confirm({ providerRef, amount }) {
      const request = HttpClientRequest.get(
        `https://api.flutterwave.com/v3/transactions/verify_by_reference?tx_ref=${encodeURIComponent(providerRef)}`,
      ).pipe(auth)
      const result = await runPayment(
        call('Flutterwave', request, FlutterwaveVerified).pipe(
          // Not found yet means the buyer hasn't paid: Flutterwave answers 404 or an empty data.
          Effect.catchIf(
            (p) => p.status === 404,
            () => Effect.succeed({ data: null }),
          ),
          retryCall('safe'),
        ),
      )
      const tx = result.data
      if (!tx || tx.tx_ref !== providerRef) return { paid: false, status: 'not paid yet', providerRef }
      // Flutterwave asks merchants to check the status, the amount and the currency before giving value.
      const paid = tx.status === 'successful' && tx.amount >= amount - 0.005
      return { paid, status: tx.status, providerRef, transactionId: String(tx.id) }
    },
  }
}

// --- Xendit (Payment Sessions) ---------------------------------------------------------------------

const XENDIT_COUNTRY: Record<string, string> = {
  IDR: 'ID',
  PHP: 'PH',
  VND: 'VN',
  THB: 'TH',
  SGD: 'SG',
  MYR: 'MY',
}
const XenditSession = Schema.Struct({
  payment_session_id: Schema.String,
  status: Schema.String,
  payment_link_url: Schema.optional(Schema.NullOr(Schema.String)),
  payment_id: Schema.optional(Schema.NullOr(Schema.String)),
})

export function xendit(creds: ProviderCredentials['xendit']): PaymentProvider<'xendit'> {
  // Xendit's own SDK sends the secret key as the Basic-auth username with no password.
  const auth = HttpClientRequest.basicAuth(creds.secretKey, '')
  return {
    id: 'xendit',
    label: 'Xendit',
    currencies: ['IDR', 'PHP', 'VND', 'THB', 'SGD', 'MYR', 'USD'],
    async start(input) {
      const currency = input.currency.toUpperCase()
      const country = XENDIT_COUNTRY[currency] ?? input.country?.toUpperCase()
      if (!country || !Object.values(XENDIT_COUNTRY).includes(country)) {
        throw new PaymentError(
          'Xendit works for shops in Indonesia, the Philippines, Vietnam, Thailand, Singapore and Malaysia.',
        )
      }
      const request = HttpClientRequest.post('https://api.xendit.co/sessions').pipe(
        auth,
        HttpClientRequest.bodyJsonUnsafe({
          reference_id: input.reference,
          session_type: 'PAY',
          mode: 'PAYMENT_LINK',
          // In whole units, with only the decimals the currency allows.
          amount: Number(input.amount.toFixed(decimalsOf(currency))),
          currency,
          country,
          description: input.description.slice(0, 255),
          success_return_url: input.returnUrl,
          cancel_return_url: input.cancelUrl,
        }),
      )
      const body = await runPayment(call('Xendit', request, XenditSession))
      if (!body.payment_link_url) throw new PaymentError('Xendit didn’t send a payment link.')
      return { kind: 'redirect', url: body.payment_link_url, providerRef: body.payment_session_id }
    },
    async confirm({ providerRef }) {
      const request = HttpClientRequest.get(`https://api.xendit.co/sessions/${encodeURIComponent(providerRef)}`).pipe(
        auth,
      )
      const body = await runPayment(call('Xendit', request, XenditSession).pipe(retryCall('safe')))
      return {
        paid: body.status === 'COMPLETED',
        status: body.status,
        providerRef,
        transactionId: body.payment_id ?? undefined,
      }
    },
  }
}

/** Public sandbox values eSewa publishes for testing; never used outside test mode. */
export const ESEWA_TEST = { productCode: 'EPAYTEST', secretKey: '8gBm/:&EnhH.1/q' } as const
