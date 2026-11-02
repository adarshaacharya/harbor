import { createHmac, randomUUID } from 'node:crypto'
import { type CallProblem, decodeBody, fetchLayer, retryCall, send, statusProblem } from '@omni/http'
import { Effect, ManagedRuntime, Schema } from 'effect'
import { type HttpClient, HttpClientRequest } from 'effect/http'

/**
 * Payment providers as small plugins: each starts a payment for an amount and later confirms it by asking
 * the provider's own status API. A browser redirect alone never marks anything paid.
 */
export const PAYMENT_PROVIDERS = ['khalti', 'esewa', 'stripe'] as const
export type PaymentProviderId = (typeof PAYMENT_PROVIDERS)[number]

/**
 * Where shops can open an account with each provider; null = most of the world. Settings shows a shop the
 * ones for its country first. Shops anywhere can also use their own QR code or bank details (payment methods).
 */
export const PROVIDER_COUNTRIES: Record<PaymentProviderId, readonly string[] | null> = {
  khalti: ['NP'],
  esewa: ['NP'],
  stripe: null,
}

export type ProviderCredentials = {
  khalti: { secretKey: string }
  esewa: { productCode: string; secretKey: string }
  stripe: { secretKey: string }
}

export type StartInput = {
  /** Our own reference, unique per attempt. */
  reference: string
  amount: number
  currency: string
  description: string
  customer?: { name?: string | null; phone?: string | null; email?: string | null }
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
  start(input: StartInput): Promise<Started>
  /** `query` is what the provider appended to the return URL. */
  confirm(input: { providerRef: string; amount: number; query: Record<string, string> }): Promise<Confirmation>
}

/** What providers send with an error: Khalti's detail (or a lookup's status), eSewa's error_message, Stripe's error. */
const ErrorReply = Schema.Struct({
  status: Schema.optional(Schema.String),
  detail: Schema.optional(Schema.String),
  error_message: Schema.optional(Schema.String),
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
      const reason = reply?.error?.message ?? reply?.status ?? reply?.detail ?? reply?.error_message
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

/** Public sandbox values eSewa publishes for testing; never used outside test mode. */
export const ESEWA_TEST = { productCode: 'EPAYTEST', secretKey: '8gBm/:&EnhH.1/q' } as const
