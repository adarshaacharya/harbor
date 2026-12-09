import { randomBytes } from 'node:crypto'
import {
  and,
  asc,
  contacts,
  conversations,
  type Db,
  decryptSecret,
  desc,
  eq,
  getOrder,
  getWorkspace,
  gt,
  inShop,
  isNotNull,
  markOrderPaid,
  messages,
  notifyTeam,
  OrderError,
  orders,
  paymentAttempts,
  paymentMethods,
  paymentProviders,
  payments,
} from '@harbor/db'
import { publicUrl } from '@harbor/env'
import { log } from '@harbor/log'
import {
  advanceFor,
  describeAdvance,
  describePaymentMethod,
  formatMoney,
  type PaymentMethodItem,
  QUEUES,
  type SendMessageJob,
} from '@harbor/shared'
import {
  ESEWA_TEST,
  esewa,
  flutterwave,
  khalti,
  mollie,
  PAYMENT_PROVIDERS,
  PaymentError,
  type PaymentProvider,
  type PaymentProviderId,
  type ProviderCredentials,
  paypal,
  paystack,
  razorpay,
  stripe,
  xendit,
} from './index.ts'

/** Anything with pg-boss's send, so this works from the server and the worker. */
type Queue = { send(name: string, data: object, options?: object): Promise<unknown> }

/** Where customers open payment pages: PUBLIC_URL, or the local server while developing. */
export const publicBase = () => publicUrl

function build(id: PaymentProviderId, testMode: boolean, creds: Record<string, string>): PaymentProvider {
  if (id === 'khalti') return khalti(creds as ProviderCredentials['khalti'], testMode)
  if (id === 'esewa') {
    const c = testMode && !creds.secretKey ? ESEWA_TEST : (creds as ProviderCredentials['esewa'])
    return esewa(c, testMode)
  }
  if (id === 'paystack') return paystack(creds as ProviderCredentials['paystack'])
  if (id === 'flutterwave') return flutterwave(creds as ProviderCredentials['flutterwave'])
  if (id === 'xendit') return xendit(creds as ProviderCredentials['xendit'])
  if (id === 'paypal') return paypal(creds as ProviderCredentials['paypal'], testMode)
  if (id === 'mollie') return mollie(creds as ProviderCredentials['mollie'])
  if (id === 'razorpay') return razorpay(creds as ProviderCredentials['razorpay'])
  return stripe(creds as ProviderCredentials['stripe'])
}

/** The providers that are on and have keys, in a fixed order. */
export async function enabledProviders(db: Db) {
  const rows = await db.select().from(paymentProviders).where(eq(paymentProviders.enabled, true))
  return PAYMENT_PROVIDERS.flatMap((id) => {
    const row = rows.find((r) => r.provider === id)
    if (!row) return []
    const creds = row.credentialsEncrypted
      ? (JSON.parse(decryptSecret(row.credentialsEncrypted)) as Record<string, string>)
      : {}
    // eSewa test mode works with eSewa's public sandbox keys; everything else needs real keys.
    if (!creds.secretKey && !(id === 'esewa' && row.testMode)) return []
    return [build(id, row.testMode, creds)]
  })
}

export const supports = (provider: PaymentProvider, currency: string) =>
  provider.currencies === null || provider.currencies.includes(currency.toUpperCase())

/** A payment_methods row as the app and the AI see it. */
export const methodItem = (row: typeof paymentMethods.$inferSelect): PaymentMethodItem => ({
  id: row.id,
  kind: row.kind,
  name: row.name,
  holder: row.holder,
  account: row.account,
  qrImage: row.qrImage,
  advance: row.advance,
  instructions: row.instructions,
  enabled: row.enabled,
})

/**
 * How customers can pay, in one line for the AI's instructions: the shop's methods (with any advance) and the
 * online payment apps that are on. No account numbers: those go out with an order's payment details. Null when
 * nothing is set up.
 */
export async function paymentSummary(db: Db, currency: string) {
  const [methods, providers] = await Promise.all([enabledMethods(db), enabledProviders(db)])
  const kind = { cash: '', qr: ' (QR code)', bank: ' (bank transfer)', other: '' } as const
  const parts = methods.map((m) =>
    m.kind === 'cash' && m.advance
      ? `${m.name} (${describeAdvance(m.advance, currency)} first, the rest on delivery)`
      : `${m.name}${kind[m.kind]}`,
  )
  if (providers.length) parts.push(`paying online with ${providers.map((p) => p.label).join(' or ')}`)
  return parts.length ? `${parts.join('; ')}. The details for an order come from send-payment-link.` : null
}

/** The shop's own payment methods (cash, QR code, bank, wallet) that are on, oldest first. */
export async function enabledMethods(db: Db): Promise<PaymentMethodItem[]> {
  const rows = await db
    .select()
    .from(paymentMethods)
    .where(eq(paymentMethods.enabled, true))
    .orderBy(asc(paymentMethods.createdAt))
  return rows.map(methodItem)
}

async function payableOrder(db: Db, orderId: string) {
  const [order] = await db.select().from(orders).where(eq(orders.id, orderId))
  if (!order) throw new PaymentError('Order not found')
  if (order.status === 'cancelled') throw new PaymentError(`Order #${order.number} is cancelled`)
  if (order.paymentStatus === 'paid') throw new PaymentError(`Order #${order.number} is already paid`)
  return order
}

type OrderRow = typeof orders.$inferSelect

/**
 * What an order asks for now, worked out here so the AI only quotes it. With nothing paid yet: a pre-order's
 * deposit now and the rest when it's ready (all of it first when the deposit is the whole order), or cash on
 * delivery's advance now and the rest on delivery, whichever is more; otherwise what's still due.
 */
export async function amountsDue(
  db: Db,
  order: { total: number; amountPaid: number; askAdvance: boolean; deposit: number | null },
) {
  const due = order.total - order.amountPaid
  const none = { due, advance: null, deposit: false, payFirst: false }
  if (order.amountPaid > 0) return none
  const advance = advanceFor(order.total, await advanceRule(db), order.askAdvance)
  const deposit = order.deposit ?? 0
  if (deposit >= order.total) return { ...none, payFirst: true }
  if (deposit > 0 && deposit >= (advance ?? 0)) return { ...none, advance: deposit, deposit: true }
  return { ...none, advance }
}

/** The shop's cash-on-delivery advance (Settings → Payments), or null when it asks none. */
export async function advanceRule(db: Db) {
  const [cash] = await db
    .select({ advance: paymentMethods.advance })
    .from(paymentMethods)
    .where(and(eq(paymentMethods.kind, 'cash'), eq(paymentMethods.enabled, true), isNotNull(paymentMethods.advance)))
    .orderBy(asc(paymentMethods.createdAt))
    .limit(1)
  return cash?.advance ?? null
}

/** The order's payment page, reusing its open link, when an online provider takes its currency. */
async function onlineLink(db: Db, order: OrderRow) {
  const providers = (await enabledProviders(db)).filter((p) => supports(p, order.currency))
  if (providers.length === 0) return null
  const [open] = await db
    .select({ token: payments.token })
    .from(payments)
    .where(and(eq(payments.orderId, order.id), eq(payments.status, 'open')))
    .orderBy(desc(payments.createdAt))
    .limit(1)
  const token = open?.token ?? randomBytes(12).toString('base64url')
  if (!open) await db.insert(payments).values({ token, orderId: order.id })
  return { url: `${publicBase()}/pay/${token}`, providers: providers.map((p) => p.label) }
}

/**
 * The payment page link for an order. Refuses orders that are paid, cancelled or have no provider that takes
 * their currency.
 */
export async function paymentLink(db: Db, orderId: string) {
  const order = await payableOrder(db, orderId)
  const link = await onlineLink(db, order)
  if (!link) throw new PaymentError(`No online payment method is set up for ${order.currency}`)
  return { ...link, order: { number: order.number, total: order.total, currency: order.currency } }
}

/**
 * Every way a customer can pay an order: the online payment page (when a provider takes its currency) and the
 * shop's own methods. The total always comes from the order. Refuses when the shop has set up neither.
 */
export async function paymentOptions(db: Db, orderId: string) {
  const order = await payableOrder(db, orderId)
  const [link, shopMethods, { due, advance, deposit, payFirst }] = await Promise.all([
    onlineLink(db, order),
    enabledMethods(db),
    amountsDue(db, order),
  ])
  // A pre-order paid in full first can't be paid in cash on delivery.
  const methods = payFirst ? shopMethods.filter((m) => m.kind !== 'cash') : shopMethods
  if (!link && methods.length === 0) throw new PaymentError('No payment method is set up yet')
  return {
    order: { number: order.number, total: order.total, currency: order.currency, paid: order.amountPaid, due },
    /** Pay this now, the rest on delivery (or, for a pre-order's deposit, when it's ready). */
    advance,
    /** The advance is a pre-order's deposit. */
    deposit,
    /** A pre-order paid in full before it's made. */
    payFirst,
    link,
    methods,
  }
}

/** The payment details as one message, for a teammate-approved send (the AI writes its own). */
export function paymentDetailsText(options: Awaited<ReturnType<typeof paymentOptions>>) {
  const money = (n: number) => formatMoney(n, options.order.currency)
  const { number, total, paid, due } = options.order
  return [
    options.advance
      ? options.deposit
        ? `Order #${number}: ${money(total)}. Please pay a ${money(options.advance)} deposit now and ${money(total - options.advance)} when it’s ready.`
        : `Order #${number}: ${money(total)}. Please pay ${money(options.advance)} now as an advance and ${money(total - options.advance)} on delivery.`
      : options.payFirst
        ? `Order #${number}: ${money(total)}, paid in full first as it’s a pre-order.`
        : paid > 0
          ? `Order #${number}: ${money(due)} left to pay (${money(paid)} paid).`
          : `Order #${number}: ${money(total)}`,
    ...(options.link ? [`Pay online: ${options.link.url}`] : []),
    ...options.methods.map(describePaymentMethod),
  ].join('\n')
}

export async function paymentByToken(db: Db, token: string) {
  const [payment] = await db.select().from(payments).where(eq(payments.token, token))
  if (!payment) return undefined
  const order = await getOrder(db, payment.orderId)
  return order ? { payment, order } : undefined
}

/** The customer's email on their profile, for providers that send a receipt. */
export async function customerEmail(db: Db, contactId: string) {
  const [contact] = await db.select({ email: contacts.email }).from(contacts).where(eq(contacts.id, contactId))
  return contact?.email ?? null
}

/**
 * Starts a try with one provider: the whole amount due, or just the advance when the order asks for one. `email`
 * is what the customer typed on the payment page, for providers that need one.
 */
export async function startAttempt(
  db: Db,
  token: string,
  providerId: string,
  part: 'full' | 'advance' = 'full',
  typedEmail?: string,
) {
  const found = await paymentByToken(db, token)
  if (!found) throw new PaymentError('This payment link does not exist')
  const { payment, order } = found
  if (payment.status === 'paid' || order.paymentStatus === 'paid') throw new PaymentError('This order is already paid')
  if (order.status === 'cancelled') throw new PaymentError('This order was cancelled')
  const provider = (await enabledProviders(db)).find((p) => p.id === providerId && supports(p, order.currency))
  if (!provider) throw new PaymentError('That payment method is not available')
  const { due, advance } = await amountsDue(db, order)
  const amount = part === 'advance' && advance ? advance : due
  const email = typedEmail?.trim() || (await customerEmail(db, order.contact.id))
  if (provider.needsEmail && !email) throw new PaymentError(`Enter your email to pay with ${provider.label}.`)
  const { country } = await getWorkspace(db)

  const [attempt] = await db
    .insert(paymentAttempts)
    .values({
      paymentId: payment.id,
      provider: provider.id,
      providerRef: 'pending',
      amount,
      currency: order.currency,
    })
    .returning({ id: paymentAttempts.id })
  if (!attempt) throw new Error('attempt insert failed')
  const base = `${publicBase()}/pay/${token}`
  const started = await provider.start({
    reference: `order-${order.number}-${attempt.id.slice(0, 8)}`,
    amount,
    currency: order.currency,
    description: `Order #${order.number}`,
    customer: { name: order.customerName ?? order.contact.name, phone: order.phone ?? order.contact.phone, email },
    country,
    returnUrl: `${base}/return/${attempt.id}`,
    cancelUrl: `${base}?canceled=1`,
    websiteUrl: publicBase(),
  })
  await db.update(paymentAttempts).set({ providerRef: started.providerRef }).where(eq(paymentAttempts.id, attempt.id))
  return started
}

/**
 * Asks the provider whether an attempt was paid. On the first confirmation the order is marked paid, the
 * customer is thanked in their chat and the team is told. Safe to call repeatedly.
 */
export async function confirmAttempt(db: Db, queue: Queue, attemptId: string, query: Record<string, string> = {}) {
  const [attempt] = await db.select().from(paymentAttempts).where(eq(paymentAttempts.id, attemptId))
  if (!attempt) throw new PaymentError('Unknown payment attempt')
  const [payment] = await db.select().from(payments).where(eq(payments.id, attempt.paymentId))
  if (!payment) throw new PaymentError('Unknown payment')
  if (attempt.status === 'paid') return { paid: true, newly: false, payment }

  const provider = (await enabledProviders(db)).find((p) => p.id === attempt.provider)
  if (!provider) throw new PaymentError('That payment method was turned off')
  const result = await provider.confirm({ providerRef: attempt.providerRef, amount: attempt.amount, query })
  // Only a definite answer ends an attempt; "not found" or pending just means the buyer has not finished yet.
  const failed = !result.paid && /expired|cancel/i.test(result.status)
  await db
    .update(paymentAttempts)
    .set({
      status: result.paid ? 'paid' : failed ? 'failed' : 'started',
      providerStatus: result.status.slice(0, 200),
      transactionId: result.transactionId ?? null,
      checkedAt: new Date(),
    })
    .where(eq(paymentAttempts.id, attempt.id))
  if (!result.paid) return { paid: false, newly: false, payment, status: result.status }

  // Only one confirmation flips the link to paid, even if the return page and the checker race.
  const [claimed] = await db
    .update(payments)
    .set({ status: 'paid', paidAt: new Date() })
    .where(and(eq(payments.id, payment.id), eq(payments.status, 'open')))
    .returning({ id: payments.id })
  if (!claimed) return { paid: true, newly: false, payment }

  try {
    await markOrderPaid(db, payment.orderId, { via: provider.label, amount: attempt.amount })
  } catch (err) {
    if (!(err instanceof OrderError)) throw err // already marked paid by hand: nothing more to do
  }
  const order = await getOrder(db, payment.orderId)
  if (order) {
    const amount = formatMoney(attempt.amount, attempt.currency)
    await notifyTeam(db, {
      kind: 'payment',
      orderId: order.id,
      conversationId: order.conversationId,
      actorType: 'system',
      body: `${amount} via ${provider.label}`,
    })
    await thankCustomer(db, queue, order, amount)
  }
  return { paid: true, newly: true, payment }
}

/**
 * Buyers sometimes pay and close the tab before coming back. Checks attempts from the last day that are
 * still open, so those payments are still recorded.
 */
/** Tells the customer in their chat that the payment for their order arrived. */
export async function thankCustomer(
  db: Db,
  queue: Queue,
  order: { number: number; conversationId: string | null; total: number; amountPaid: number; currency: string },
  amount: string,
) {
  const rest = order.total - order.amountPaid
  if (!order.conversationId) return
  const [thanks] = await db
    .insert(messages)
    .values({
      conversationId: order.conversationId,
      direction: 'outbound',
      senderType: 'user',
      content: `Payment of ${amount} received for order #${order.number}. Thank you!${rest > 0.005 ? ` ${formatMoney(rest, order.currency)} is left to pay on delivery.` : ''}`,
      status: 'pending',
    })
    .returning({ id: messages.id })
  if (!thanks) return
  await db.update(conversations).set({ lastMessageAt: new Date() }).where(eq(conversations.id, order.conversationId))
  await queue.send(QUEUES.sendMessage, { messageId: thanks.id } satisfies SendMessageJob, { retryLimit: 3 })
}

export async function checkOpenAttempts(db: Db, queue: Queue) {
  const open = await db
    .select({ id: paymentAttempts.id, shopId: paymentAttempts.shopId })
    .from(paymentAttempts)
    .where(and(eq(paymentAttempts.status, 'started'), gt(paymentAttempts.createdAt, new Date(Date.now() - 86_400_000))))
    .limit(50)
  for (const { id, shopId } of open) {
    await inShop(shopId, () => confirmAttempt(db, queue, id)).catch((err) =>
      log.warn('[payments] check failed:', err instanceof Error ? err.message : err),
    )
  }
}
