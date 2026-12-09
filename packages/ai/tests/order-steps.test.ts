/**
 * The order facts code keeps, whatever the agent does: marking an order delivered records the date and who did it,
 * and an order not yet confirmed can't be marked delivered. (What the agent does by the shop's Orders skill is the
 * `sales-replies` eval.)
 */
import { contacts, eq, getDb, getWorkspace, markDelivered, OrderError, orderEvents, orders, sql } from '@harbor/db'
import { expect, it } from 'vitest'
import { inDevShop } from './shop.ts'

const agent = { ai: true, name: 'the sales agent' } as const

async function withOrder(status: 'pending' | 'fulfilled', fn: (orderId: string) => Promise<void>) {
  const db = getDb()
  const [contact] = await db.insert(contacts).values({ name: 'Test order steps' }).returning({ id: contacts.id })
  if (!contact) throw new Error('No contact')
  try {
    const [{ next = 1 } = {}] = await db
      .select({ next: sql`coalesce(max(${orders.number}), 1000) + 1`.mapWith(Number) })
      .from(orders)
    const [order] = await db
      .insert(orders)
      .values({
        number: next,
        contactId: contact.id,
        currency: (await getWorkspace(db)).currency,
        subtotal: 2400,
        total: 2400,
        createdBy: 'ai',
        status,
        ...(status === 'fulfilled' ? { confirmedAt: new Date(), fulfilledAt: new Date() } : {}),
      })
      .returning({ id: orders.id })
    if (!order) throw new Error('No order')
    await fn(order.id)
  } finally {
    await db.delete(orders).where(eq(orders.contactId, contact.id))
    await db.delete(contacts).where(eq(contacts.id, contact.id))
  }
}

it('marks a sent order delivered, with the date and the agent as who did it', () =>
  inDevShop(() =>
    withOrder('fulfilled', async (id) => {
      const db = getDb()
      await markDelivered(db, id, agent, 'got it')
      const [after] = await db.select().from(orders).where(eq(orders.id, id))
      const [event] = await db.select().from(orderEvents).where(eq(orderEvents.orderId, id))
      expect(after?.deliveredAt).toBeTruthy()
      expect(event?.actorType).toBe('ai')
    }),
  ))

it('refuses to mark an order delivered before it is confirmed', () =>
  inDevShop(() =>
    withOrder('pending', async (id) => {
      await expect(markDelivered(getDb(), id, agent)).rejects.toBeInstanceOf(OrderError)
    }),
  ))
