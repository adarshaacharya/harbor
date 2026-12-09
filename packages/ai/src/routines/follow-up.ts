import {
  and,
  bookings,
  contacts,
  eq,
  getDb,
  getWorkspace,
  goals,
  gt,
  products,
  routineRuns,
  routines,
  shopEvents,
  sql,
} from '@harbor/db'
import { type FollowUpCondition, type FollowUpStop, isOrderEvent, type RoutineEvent } from '@harbor/shared'
import { beginFollowUp, endFollowUp } from '../follow-ups/run.ts'

type Routine = typeof routines.$inferSelect

const HOUR = 3_600_000
const DAY = 86_400_000

/** Who an event is about, and what the routine's checks need to know. */
type Subject = {
  conversationId: string | null
  contactId: string
  customer: string
  optedOut: boolean
  /** Has an order (another one, for an order event). */
  ordered: boolean
  order?: { id: string; number: number; unpaid: boolean; cod: boolean; paysOnline: boolean }
  /** A checkout they left on the online store, in words for the AI, with its link. */
  cart?: string
}

export type FollowUpResult =
  | { started: false; reason: string /** Who it was about, when known. */; customer?: string }
  | { started: true; report: string; goalId: string }

async function orderSubject(orderId: string): Promise<Subject | undefined> {
  const { rows } = await getDb().execute<{
    id: string
    number: number
    conversation_id: string | null
    contact_id: string
    customer: string
    opted_out: boolean
    ordered: boolean
    unpaid: boolean
    cod: boolean
    pays_first: boolean
    provider: boolean
  }>(sql`
    select o.id, o.number, o.conversation_id, o.contact_id, coalesce(ct.name, ct.phone, 'the customer') as customer,
      ct.opted_out_at is not null as opted_out,
      exists (select 1 from orders x where x.contact_id = o.contact_id and x.id <> o.id) as ordered,
      o.payment_status = 'unpaid' as unpaid,
      coalesce(o.pays_on_delivery, false) as cod,
      coalesce(o.pays_on_delivery = false, false) as pays_first,
      exists (select 1 from payment_providers p where p.shop_id = o.shop_id and p.enabled
        -- as enabledProviders: keys saved, or eSewa's public test keys
        and (p.credentials_encrypted is not null or (p.provider = 'esewa' and p.test_mode))) as provider
    from orders o join contacts ct on ct.id = o.contact_id
    where o.id = ${orderId}`)
  const o = rows[0]
  if (!o) return undefined
  return {
    conversationId: o.conversation_id,
    contactId: o.contact_id,
    customer: o.customer,
    optedOut: o.opted_out,
    ordered: o.ordered,
    order: {
      id: o.id,
      number: o.number,
      unpaid: o.unpaid,
      cod: o.cod,
      paysOnline: o.pays_first && o.provider,
    },
  }
}

async function chatSubject(conversationId: string): Promise<Subject | undefined> {
  const { rows } = await getDb().execute<{
    contact_id: string
    customer: string
    opted_out: boolean
    ordered: boolean
  }>(sql`
    select c.contact_id, coalesce(ct.name, ct.phone, 'the customer') as customer,
      ct.opted_out_at is not null as opted_out,
      exists (select 1 from orders x where x.contact_id = c.contact_id) as ordered
    from conversations c join contacts ct on ct.id = c.contact_id
    where c.id = ${conversationId}`)
  const c = rows[0]
  if (!c) return undefined
  return { conversationId, contactId: c.contact_id, customer: c.customer, optedOut: c.opted_out, ordered: c.ordered }
}

/** The customer whose left checkout the event is about (matched to their chat when it was found). */
async function cartSubject(eventId: string): Promise<Subject | undefined> {
  const [event] = await getDb().select({ data: shopEvents.data }).from(shopEvents).where(eq(shopEvents.id, eventId))
  const cart = event?.data?.cart
  if (!cart) return undefined
  const subject = await chatSubject(cart.conversationId)
  return subject && { ...subject, cart: `${cart.items.join(', ')} (${cart.total}); link to finish: ${cart.url}` }
}

/** Stops code keeps for every order follow-up: nobody is chased about a cancelled order, or for money already paid. */
const autoStops = (order: NonNullable<Subject['order']>): FollowUpStop[] => [
  'cancelled',
  ...(order.unpaid ? (['paid'] as const) : []),
]

/** Jobs saved with the old fixed "Only if" choices still check them; new ones say it in their own words. */
const CHECKS: Record<FollowUpCondition, (s: Subject) => boolean> = {
  pays_online: (s) => Boolean(s.order?.paysOnline),
  cash_on_delivery: (s) => Boolean(s.order?.cod),
  unpaid: (s) => Boolean(s.order?.unpaid),
  never_ordered: (s) => !s.ordered,
}

const FAILED_CHECK: Record<FollowUpCondition, string> = {
  pays_online: 'They are not paying online',
  cash_on_delivery: 'They are not paying cash on delivery',
  unpaid: 'The order is already paid',
  never_ordered: 'They have ordered before',
}

/**
 * The goal's objective: the routine's instructions with {customer}, {order} and {product} filled in. An order the
 * instructions don't mention is added at the end, so the AI knows which one it is about.
 */
export function fillObjective(
  instructions: string,
  fill: { customer?: string; order?: number; product?: string; cart?: string; booking?: string },
) {
  let text = instructions
    .replaceAll('{booking}', fill.booking ?? 'their booking')
    .replaceAll('{customer}', fill.customer ?? 'the customer')
    .replaceAll('{order}', fill.order ? `order #${fill.order}` : 'the order')
    .replaceAll('{product}', fill.product ?? 'the product')
    .replaceAll('{cart}', fill.cart ?? 'their cart')
  if (fill.order && !instructions.includes('{order}')) text = `${text} (order #${fill.order})`
  if (fill.cart && !instructions.includes('{cart}')) text = `${text} (their cart: ${fill.cart})`
  return text.slice(0, 1000)
}

/** Keeps a follow-up the routine started in its run history. */
async function recordRun(routine: Routine, key: string, report: string) {
  await getDb()
    .insert(routineRuns)
    .values({ routineId: routine.id, source: 'event', key, status: 'quiet', report, finishedAt: new Date() })
    .onConflictDoNothing()
}

/**
 * Starts the routine's follow-up with the customer an event is about, in the current shop, when its checks pass.
 * The sales AI then works on it as a goal: messages in the customer's chat, waits, and stops on the routine's
 * conditions or when it runs out of messages or time.
 */
export async function startFollowUp(
  routine: Routine,
  event: { id: string; type: RoutineEvent; subjectId: string },
): Promise<FollowUpResult> {
  const plan = routine.followUp
  if (!plan) throw new Error('Not a follow-up routine')
  const skip = (reason: string): FollowUpResult => ({ started: false, reason })
  const subject = isOrderEvent(event.type)
    ? await orderSubject(event.subjectId)
    : event.type === 'chat.quiet'
      ? await chatSubject(event.subjectId)
      : event.type === 'checkout.abandoned'
        ? await cartSubject(event.id)
        : undefined
  if (!subject) return skip('It is not about a customer')
  const skipFor = (reason: string): FollowUpResult => ({ started: false, reason, customer: subject.customer })
  if (!subject.conversationId) return skipFor('There is no chat to message them in')
  if (subject.optedOut) return skipFor('They asked not to be messaged')
  const failed = plan.onlyIf.find((c) => !CHECKS[c](subject))
  if (failed) return skipFor(FAILED_CHECK[failed])

  const db = getDb()
  const [running] = await db
    .select({ id: goals.id })
    .from(goals)
    .where(
      and(
        eq(goals.conversationId, subject.conversationId),
        eq(goals.status, 'active'),
        // About a chat, one follow-up at a time; about an order, one per order from this routine.
        subject.order ? eq(goals.routineId, routine.id) : undefined,
        subject.order ? eq(goals.orderId, subject.order.id) : undefined,
      ),
    )
    .limit(1)
  if (running) return skipFor('A follow-up is already running in this chat')
  if (plan.cooldownDays > 0) {
    const [recent] = await db
      .select({ id: goals.id })
      .from(goals)
      .where(
        and(
          eq(goals.routineId, routine.id),
          eq(goals.contactId, subject.contactId),
          gt(goals.createdAt, new Date(Date.now() - plan.cooldownDays * DAY)),
        ),
      )
      .limit(1)
    if (recent) return skipFor(`Already followed up with them in the last ${plan.cooldownDays} days`)
  }

  // Safety stops, whatever the job says: a cancelled order, and the money arriving when it was unpaid at the start.
  // When the job applies and when else to stop are its own words, judged by the AI at each step.
  const stops = new Set<FollowUpStop>([...plan.stopWhen, ...(subject.order ? autoStops(subject.order) : [])])
  const first = new Date(Date.now() + plan.firstAfterHours * HOUR)
  const goal = await beginFollowUp({
    kind: 'routine',
    routineId: routine.id,
    objective: fillObjective(routine.instructions, {
      customer: subject.customer,
      order: subject.order?.number,
      cart: subject.cart,
    }),
    conversationId: subject.conversationId,
    contactId: subject.contactId,
    orderId: subject.order?.id ?? null,
    stopWhen: [...stops],
    nextCheckAt: first,
    maxAttempts: plan.maxMessages,
    gapHours: plan.gapHours,
    deadlineAt: new Date(first.getTime() + plan.giveUpAfterDays * DAY),
    createdBy: 'system',
  })
  if (!goal) return skipFor('Already following up on this order')
  const report = `Following up with ${subject.customer}${subject.order ? ` about order #${subject.order.number}` : ''}`
  return { started: true, report, goalId: goal.id }
}

/** The shop's switched-on routine for a customer's request (to hear about a restock or a price drop), if any. */
export async function requestRoutine(
  event: 'restock.requested' | 'price.requested' | 'booking.made' = 'restock.requested',
) {
  const [routine] = await getDb()
    .select()
    .from(routines)
    .where(
      and(
        eq(routines.enabled, true),
        sql`${routines.trigger}->>'event' = ${event}`,
        sql`${routines.followUp} is not null`,
      ),
    )
    .orderBy(routines.createdAt)
    .limit(1)
  return routine
}
export const restockRoutine = () => requestRoutine('restock.requested')

/**
 * A customer asked to hear when a product is back, or when it gets cheaper (`belowPrice`): the routine's follow-up
 * waits for that, then messages them. Returns false when the shop has no such routine switched on.
 */
export async function startRequestFollowUp(input: {
  conversationId: string
  contactId: string
  variantId: string
  product: string
  belowPrice?: number
}) {
  const routine = await requestRoutine(input.belowPrice === undefined ? 'restock.requested' : 'price.requested')
  const plan = routine?.followUp
  if (!routine || !plan) return false
  const goal = await beginFollowUp({
    kind: 'routine',
    routineId: routine.id,
    objective: fillObjective(routine.instructions, { product: input.product }),
    conversationId: input.conversationId,
    contactId: input.contactId,
    variantId: input.variantId,
    belowPrice: input.belowPrice ?? null,
    stopWhen: plan.stopWhen,
    // Woken when it is back in stock, or cheaper.
    nextCheckAt: null,
    maxAttempts: plan.maxMessages,
    gapHours: plan.gapHours,
    deadlineAt: new Date(Date.now() + plan.giveUpAfterDays * DAY),
    createdBy: 'ai',
  })
  if (goal) {
    const what = input.belowPrice === undefined ? 'is back' : 'gets cheaper'
    await recordRun(routine, `request:${goal.id}`, `Will tell the customer when ${input.product} ${what}`)
  }
  return true
}
export const startRestockFollowUp = (input: Omit<Parameters<typeof startRequestFollowUp>[0], 'belowPrice'>) =>
  startRequestFollowUp(input)

/** A reminder this long before a booking; one booked sooner than this gets none. */
const REMIND_BEFORE_MS = 24 * 60 * 60_000

/**
 * Keeps a booking's reminder in step with it: any reminder waiting for it ends, and while it's still booked (in a
 * chat, far enough ahead) a new one waits until the day before, through the shop's "Booking reminders" routine, so
 * the AI writes it in the chat's language, within its window and quiet hours. Call after a booking is made, moved or
 * cancelled.
 */
export async function remindForBooking(bookingId: string) {
  const db = getDb()
  const waiting = await db
    .select({ id: goals.id })
    .from(goals)
    .where(and(eq(goals.bookingId, bookingId), eq(goals.status, 'active')))
  for (const goal of waiting) await endFollowUp(goal.id, { status: 'cancelled', outcome: 'The booking changed' })
  const [row] = await db
    .select({ b: bookings, service: products.name, customer: contacts.name })
    .from(bookings)
    .innerJoin(products, eq(products.id, bookings.productId))
    .innerJoin(contacts, eq(contacts.id, bookings.contactId))
    .where(eq(bookings.id, bookingId))
  const remindAt = row ? new Date(row.b.startsAt.getTime() - REMIND_BEFORE_MS) : null
  if (row?.b.status !== 'booked' || !row.b.conversationId || !remindAt || remindAt <= new Date()) return
  const routine = await requestRoutine('booking.made')
  if (!routine?.followUp) return
  const { timezone } = await getWorkspace(db)
  const when = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(row.b.startsAt)
  await beginFollowUp({
    kind: 'routine',
    routineId: routine.id,
    objective: fillObjective(routine.instructions, {
      customer: row.customer ?? undefined,
      booking: `their ${row.service} booking on ${when}`,
    }),
    conversationId: row.b.conversationId,
    contactId: row.b.contactId,
    bookingId,
    stopWhen: routine.followUp.stopWhen,
    nextCheckAt: remindAt,
    maxAttempts: 1,
    gapHours: routine.followUp.gapHours,
    deadlineAt: row.b.startsAt,
    createdBy: 'ai',
  })
}
