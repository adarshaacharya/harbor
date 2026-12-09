/**
 * The shop's weekly cap on messages it starts to one customer. Ways it could go wrong: messages about the customer's
 * own order or booking count (they're service, and must never be held back); the cap lets one more through; a cap of
 * 0 limits anything; the broadcast preview counts differently from the send. No AI, no sending.
 */
import {
  addGoalEvent,
  cappedAmong,
  contacts,
  eq,
  getDb,
  goals,
  orders,
  overSendingCap,
  startedMessages,
  workspaceSettings,
} from '@harbor/db'
import { expect, it } from 'vitest'
import { inDevShop } from './shop.ts'

it('counts only marketing messages the shop started, and holds the line at the cap', () =>
  inDevShop(async () => {
    const db = getDb()
    const [{ sendingCap = 3 } = {}] = await db
      .select({ sendingCap: workspaceSettings.sendingCap })
      .from(workspaceSettings)
    const [customer] = await db.insert(contacts).values({ name: 'Cap Test' }).returning({ id: contacts.id })
    if (!customer) throw new Error('setup failed')
    const [order] = await db.select({ id: orders.id }).from(orders).limit(1)
    const goal = async (orderId?: string) => {
      const [row] = await db
        .insert(goals)
        .values({
          kind: 'custom',
          objective: 'test',
          contactId: customer.id,
          orderId: orderId ?? null,
          createdBy: 'ai',
        })
        .returning({ id: goals.id })
      if (row) await addGoalEvent(db, row.id, 'messaged', 'test')
      return row?.id
    }
    try {
      await db.update(workspaceSettings).set({ sendingCap: 2 })
      // About their own order: service, never counted.
      if (order) await goal(order.id)
      expect(await startedMessages(db, customer.id)).toBe(0)
      await goal()
      expect(await overSendingCap(db, customer.id)).toBe(false)
      await goal()
      expect(await startedMessages(db, customer.id)).toBe(2)
      expect(await overSendingCap(db, customer.id)).toBe(true)
      expect(await cappedAmong(db, [customer.id])).toBe(1)
      // 0 means no limit.
      await db.update(workspaceSettings).set({ sendingCap: 0 })
      expect(await overSendingCap(db, customer.id)).toBe(false)
      expect(await cappedAmong(db, [customer.id])).toBe(0)
    } finally {
      await db.update(workspaceSettings).set({ sendingCap })
      await db.delete(goals).where(eq(goals.contactId, customer.id))
      await db.delete(contacts).where(eq(contacts.id, customer.id))
    }
  }))
