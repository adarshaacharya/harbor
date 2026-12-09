/**
 * The stops code keeps on a follow-up job, whatever the job's words say: a chase of an unpaid order stops when it's
 * cancelled or paid; one of an order already paid needs no "paid" stop. (Whether the AI then works on the order or
 * gives up, from the job's own words, is the follow-up-jobs eval.) Made-up customers and orders in the dev shop,
 * removed after; nothing is sent.
 */
import {
  contacts,
  conversations,
  eq,
  getDb,
  getWorkspace,
  goals,
  inArray,
  inboxes,
  orderItems,
  orders,
  routines,
  shopEvents,
  sql,
} from '@harbor/db'
import { expect, it } from 'vitest'
import { startFollowUp } from '../src/routines/follow-up.ts'
import { ROUTINE_TEMPLATES } from '../src/routines/templates.ts'
import { inDevShop } from './shop.ts'

const one = <T>(rows: T[]) => {
  const [row] = rows
  if (!row) throw new Error('Insert returned nothing')
  return row
}

/** The stops a cash-on-delivery chase starts with on a new order, paid or not. */
function stopsFor(paid: boolean) {
  return inDevShop(async () => {
    const db = getDb()
    const cod = ROUTINE_TEMPLATES.find((t) => t.key === 'check-cod-orders')
    if (!cod?.followUp) throw new Error('No check-cod-orders template')
    const [inbox] = await db.select({ id: inboxes.id }).from(inboxes).limit(1)
    if (!inbox) throw new Error('The dev shop needs an inbox')
    const { currency } = await getWorkspace(db)
    // The template as a job in this shop, switched off so nothing fires it.
    const routine = one(
      await db
        .insert(routines)
        .values({
          name: 'Test COD check',
          instructions: cod.instructions,
          trigger: cod.trigger,
          followUp: cod.followUp,
          toolsets: [],
          notify: 'never',
          channels: ['inbox'],
          enabled: false,
        })
        .returning(),
    )
    const { id: contactId } = one(
      await db.insert(contacts).values({ name: 'Test jobs' }).returning({ id: contacts.id }),
    )
    const { id: conversationId } = one(
      await db.insert(conversations).values({ inboxId: inbox.id, contactId }).returning({ id: conversations.id }),
    )
    let orderId: string | undefined
    try {
      const [{ next = 1 } = {}] = await db
        .select({ next: sql<number>`coalesce(max(${orders.number}), 1000) + 1` })
        .from(orders)
      const order = one(
        await db
          .insert(orders)
          .values({
            number: next,
            contactId,
            conversationId,
            currency,
            subtotal: 2400,
            total: 2400,
            customerName: 'Test',
            phone: '9800000000',
            address: 'Test street',
            city: 'Lalitpur',
            createdBy: 'ai',
            status: 'confirmed',
            confirmedAt: new Date(),
            paymentMethod: 'Cash on delivery',
            paysOnDelivery: true,
            ...(paid ? { paymentStatus: 'paid' as const, amountPaid: 2400, paidAt: new Date() } : {}),
          })
          .returning({ id: orders.id }),
      )
      orderId = order.id
      await db
        .insert(orderItems)
        .values({ orderId: order.id, productName: 'Test Job Kurta', variantLabel: 'M', unitPrice: 2400, quantity: 1 })
      const started = await startFollowUp(routine, {
        id: crypto.randomUUID(),
        type: 'order.confirmed',
        subjectId: order.id,
      })
      if (!started.started) throw new Error(`Not started: ${started.reason}`)
      const [goal] = await db.select({ stopWhen: goals.stopWhen }).from(goals).where(eq(goals.id, started.goalId))
      return goal?.stopWhen ?? []
    } finally {
      await db.delete(routines).where(eq(routines.id, routine.id))
      await db.delete(shopEvents).where(inArray(shopEvents.subjectId, [conversationId, ...(orderId ? [orderId] : [])]))
      await db.delete(conversations).where(eq(conversations.id, conversationId))
      if (orderId) await db.delete(orders).where(eq(orders.id, orderId))
      await db.delete(contacts).where(eq(contacts.id, contactId))
    }
  })
}

it('stops chasing an unpaid order when it’s cancelled or paid', async () => {
  const stops = await stopsFor(false)
  expect(stops).toContain('cancelled')
  expect(stops).toContain('paid')
})

it('needs no “paid” stop for an order already paid', async () => {
  expect(await stopsFor(true)).not.toContain('paid')
})
