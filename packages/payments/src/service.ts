import { randomBytes } from 'node:crypto'
import {
  and,
  conversations,
  type Db,
  decryptSecret,
  desc,
  eq,
  getOrder,
  gt,
  inShop,
  markOrderPaid,
  messages,
  notifyTeam,
  OrderError,
  orders,
  paymentAttempts,
  paymentProviders,
  payments,
} from '@omni/db'
import { formatMoney, QUEUES, type SendMessageJob } from '@omni/shared'
import {
  ESEWA_TEST,
  esewa,
  khalti,
  PAYMENT_PROVIDERS,
  PaymentError,
  type PaymentProvider,
  type PaymentProviderId,
  type ProviderCredentials,
  stripe,
} from './index.ts'

/** Anything with pg-boss's send, so this works from the server and the worker. */
type Queue = { send(name: string, data: object, options?: object): Promise<unknown> }

/** Where customers open payment pages: PUBLIC_URL, or the local server while developing. */
export const publicBase = () => (process.env.PUBLIC_URL ?? 'http://localhost:3000').replace(/\/$/, '')

function build(id: PaymentProviderId, testMode: boolean, creds: Record<string, string>): PaymentProvider {
  if (id === 'khalti') return khalti(creds as ProviderCredentials['khalti'], testMode)
  if (id === 'esewa') {
    const c = testMode && !creds.secretKey ? ESEWA_TEST : (creds as ProviderCredentials['esewa'])
    return esewa(c, testMode)
  }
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

/**
 * The payment page link for an order, reusing its open link. Refuses orders that are paid, cancelled or
 * have no provider that takes their currency.
 */
export async function paymentLink(db: Db, orderId: string) {
  const [order] = await db.select().from(orders).where(eq(orders.id, orderId))
  if (!order) throw new PaymentError('Order not found')
  if (order.status === 'cancelled') throw new PaymentError(`Order #${order.number} is cancelled`)
  if (order.paymentStatus === 'paid') throw new PaymentError(`Order #${order.number} is already paid`)
  const providers = (await enabledProviders(db)).filter((p) => supports(p, order.currency))
  if (providers.length === 0) throw new PaymentError(`No online payment method is set up for ${order.currency}`)

  const [open] = await db
    .select({ token: payments.token })
    .from(payments)
    .where(and(eq(payments.orderId, orderId), eq(payments.status, 'open')))
    .orderBy(desc(payments.createdAt))
    .limit(1)
  const token = open?.token ?? randomBytes(12).toString('base64url')
  if (!open) await db.insert(payments).values({ token, orderId })
  return {
    url: `${publicBase()}/pay/${token}`,
    order: { number: order.number, total: order.total, currency: order.currency },
    providers: providers.map((p) => p.label),
  }
}

export async function paymentByToken(db: Db, token: string) {
  const [payment] = await db.select().from(payments).where(eq(payments.token, token))
  if (!payment) return undefined
  const order = await getOrder(db, payment.orderId)
  return order ? { payment, order } : undefined
}

/** Starts a try with one provider, always for the order's current total. */
export async function startAttempt(db: Db, token: string, providerId: string) {
  const found = await paymentByToken(db, token)
  if (!found) throw new PaymentError('This payment link does not exist')
  const { payment, order } = found
  if (payment.status === 'paid' || order.paymentStatus === 'paid') throw new PaymentError('This order is already paid')
  if (order.status === 'cancelled') throw new PaymentError('This order was cancelled')
  const provider = (await enabledProviders(db)).find((p) => p.id === providerId && supports(p, order.currency))
  if (!provider) throw new PaymentError('That payment method is not available')

  const [attempt] = await db
    .insert(paymentAttempts)
    .values({
      paymentId: payment.id,
      provider: provider.id,
      providerRef: 'pending',
      amount: order.total,
      currency: order.currency,
    })
    .returning({ id: paymentAttempts.id })
  if (!attempt) throw new Error('attempt insert failed')
  const base = `${publicBase()}/pay/${token}`
  const started = await provider.start({
    reference: `order-${order.number}-${attempt.id.slice(0, 8)}`,
    amount: order.total,
    currency: order.currency,
    description: `Order #${order.number}`,
    customer: { name: order.customerName ?? order.contact.name, phone: order.phone ?? order.contact.phone },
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
    if (order.conversationId) {
      const [thanks] = await db
        .insert(messages)
        .values({
          conversationId: order.conversationId,
          direction: 'outbound',
          senderType: 'user',
          content: `Payment of ${amount} received for order #${order.number}. Thank you!`,
          status: 'pending',
        })
        .returning({ id: messages.id })
      if (thanks) {
        await db
          .update(conversations)
          .set({ lastMessageAt: new Date() })
          .where(eq(conversations.id, order.conversationId))
        await queue.send(QUEUES.sendMessage, { messageId: thanks.id } satisfies SendMessageJob, { retryLimit: 3 })
      }
    }
  }
  return { paid: true, newly: true, payment }
}

/**
 * Buyers sometimes pay and close the tab before coming back. Checks attempts from the last day that are
 * still open, so those payments are still recorded.
 */
export async function checkOpenAttempts(db: Db, queue: Queue) {
  const open = await db
    .select({ id: paymentAttempts.id, shopId: paymentAttempts.shopId })
    .from(paymentAttempts)
    .where(and(eq(paymentAttempts.status, 'started'), gt(paymentAttempts.createdAt, new Date(Date.now() - 86_400_000))))
    .limit(50)
  for (const { id, shopId } of open) {
    await inShop(shopId, () => confirmAttempt(db, queue, id)).catch((err) =>
      console.warn('[payments] check failed:', err instanceof Error ? err.message : err),
    )
  }
}
