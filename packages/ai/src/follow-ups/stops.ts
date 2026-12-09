import { and, eq, getDb, goals, type SQL, sql } from '@harbor/db'
import type { FollowUpStop, ShopEventType } from '@harbor/shared'
import type { Ending } from './finish.ts'
import { endFollowUp, wakeFollowUp } from './run.ts'

type OrderStop = Exclude<FollowUpStop, 'replied'>

/**
 * A follow-up's stop conditions about its order: the shop event that announces each, how to see it on the order (for
 * the sweep, which catches what an event missed), and how the follow-up ends. Cancelled is checked first.
 */
export const ORDER_STOPS: Record<OrderStop, { event: ShopEventType; holds: SQL; ending: Ending }> = {
  cancelled: {
    event: 'order.cancelled',
    holds: sql`o.status = 'cancelled'`,
    ending: { status: 'cancelled', outcome: 'The order was cancelled' },
  },
  paid: { event: 'order.paid', holds: sql`o.payment_status = 'paid'`, ending: { status: 'done', outcome: 'Paid' } },
  confirmed: {
    event: 'order.customer_confirmed',
    holds: sql`o.customer_confirmed_at is not null`,
    ending: { status: 'done', outcome: 'They confirmed the order' },
  },
  fulfilled: {
    event: 'order.fulfilled',
    holds: sql`o.status = 'fulfilled'`,
    ending: { status: 'done', outcome: 'The order went out' },
  },
  delivered: {
    event: 'order.delivered',
    holds: sql`o.delivered_at is not null`,
    ending: { status: 'done', outcome: 'The order was delivered' },
  },
  returned: {
    event: 'order.returned',
    holds: sql`o.returned_at is not null`,
    ending: { status: 'cancelled', outcome: 'The order came back' },
  },
}

/** A customer who writes back is a conversation again; the sales AI takes it from there. */
export const REPLIED: Ending = { status: 'done', outcome: 'The customer wrote back' }

/** Active follow-ups in the current shop that stop on `stop`, matching `where`. */
async function stoppingOn(stop: FollowUpStop, where: SQL) {
  return getDb()
    .select({ id: goals.id })
    .from(goals)
    .where(and(eq(goals.status, 'active'), sql`${stop} = any(${goals.stopWhen})`, where))
}

async function endAll(rows: { id: string }[], ending: Ending) {
  let ended = 0
  for (const { id } of rows) if (await endFollowUp(id, ending)) ended++
  return ended
}

/** A shop event in the current shop ends the follow-ups it settles: their order was paid, cancelled, sent, delivered or back. */
export async function followUpsOnEvent(event: { type: ShopEventType; subjectId: string }) {
  // A new day to pay by (often a promise in chat): reminders on the order look again now and wait for it.
  if (event.type === 'order.pay_by_set') {
    const running = await getDb()
      .select({ id: goals.id })
      .from(goals)
      .where(and(eq(goals.status, 'active'), eq(goals.orderId, event.subjectId)))
    let woken = 0
    for (const { id } of running) if (await wakeFollowUp(id, { kind: 'due' })) woken++
    return woken
  }
  const entry = Object.entries(ORDER_STOPS).find(([, s]) => s.event === event.type)
  if (!entry) return 0
  const [stop, { ending }] = entry
  return endAll(await stoppingOn(stop as OrderStop, eq(goals.orderId, event.subjectId)), ending)
}

/** The customer wrote in this chat (current shop): follow-ups that stop on a reply end now. */
export async function followUpsOnReply(conversationId: string) {
  return endAll(await stoppingOn('replied', eq(goals.conversationId, conversationId)), REPLIED)
}
