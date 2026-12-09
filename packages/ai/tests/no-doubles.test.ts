/**
 * A retried reply that asks the team the same thing again reuses the request already waiting, so the team is asked
 * (and notified) once; a different request still gets its own.
 */
import { and, approvals, contacts, conversations, eq, getDb, inboxes, requestApproval } from '@harbor/db'
import { expect, it } from 'vitest'
import { inDevShop } from './shop.ts'

it('asks the team once for the same request, and again for a different one', () =>
  inDevShop(async () => {
    const db = getDb()
    const [inbox] = await db.select({ id: inboxes.id }).from(inboxes).limit(1)
    if (!inbox) throw new Error('The dev shop needs an inbox')
    const [contact] = await db.insert(contacts).values({ name: 'Test Doubles' }).returning({ id: contacts.id })
    if (!contact) throw new Error('No contact')
    const [chat] = await db
      .insert(conversations)
      .values({ inboxId: inbox.id, contactId: contact.id })
      .returning({ id: conversations.id })
    if (!chat) throw new Error('No chat')
    try {
      const ask = (orderNumber: number) =>
        requestApproval(db, {
          kind: 'refund',
          conversationId: chat.id,
          summary: `Refund order #${orderNumber}`,
          payload: { orderNumber, amount: 2400 },
        })
      const waiting = async () =>
        (
          await db
            .select({ id: approvals.id })
            .from(approvals)
            .where(and(eq(approvals.conversationId, chat.id), eq(approvals.status, 'pending')))
        ).length

      const first = await ask(1001)
      const again = await ask(1001)
      expect(again?.id).toBe(first?.id)
      expect(await waiting()).toBe(1)

      await ask(1002)
      expect(await waiting()).toBe(2)
    } finally {
      await db.delete(conversations).where(eq(conversations.id, chat.id))
      await db.delete(contacts).where(eq(contacts.id, contact.id))
    }
  }))
