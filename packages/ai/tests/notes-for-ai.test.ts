/**
 * A teammate's note reaches the AI only when it's marked for the AI, from any of the customer's chats; plain notes
 * and messages never do. (Whether the sales agent follows such a note is the `sales-chat` eval.)
 */
import { contacts, conversations, eq, getDb, inboxes, messages, notesForAi } from '@harbor/db'
import { expect, it } from 'vitest'
import { inDevShop } from './shop.ts'

it('gives the AI only the notes marked for it, newest first, from all the customer’s chats', () =>
  inDevShop(async () => {
    const db = getDb()
    const [inbox] = await db.select({ id: inboxes.id }).from(inboxes).limit(1)
    if (!inbox) throw new Error('The dev shop needs an inbox')
    const [contact] = await db.insert(contacts).values({ name: 'Test Notes For AI' }).returning({ id: contacts.id })
    if (!contact) throw new Error('No contact')
    try {
      const chat = async () => {
        const [row] = await db
          .insert(conversations)
          .values({ inboxId: inbox.id, contactId: contact.id })
          .returning({ id: conversations.id })
        if (!row) throw new Error('No chat')
        return row.id
      }
      const [first, second] = [await chat(), await chat()]
      const note = (conversationId: string, content: string, o: { forAi?: boolean; at: number }) =>
        db.insert(messages).values({
          conversationId,
          direction: 'outbound',
          senderType: 'user',
          content,
          status: 'sent',
          isPrivate: true,
          forAi: o.forAi ?? false,
          createdAt: new Date(Date.now() - o.at * 60_000),
        })
      await note(first, 'VIP, free delivery OK', { forAi: true, at: 10 })
      await note(first, 'Ask Sita about her size', { at: 5 })
      await note(second, 'Prefers evening delivery', { forAi: true, at: 1 })
      await db.insert(messages).values({
        conversationId: second,
        direction: 'inbound',
        senderType: 'contact',
        content: 'Hello',
        status: 'received',
      })

      expect(await notesForAi(db, contact.id)).toEqual(['Prefers evening delivery', 'VIP, free delivery OK'])
    } finally {
      await db.delete(conversations).where(eq(conversations.contactId, contact.id))
      await db.delete(contacts).where(eq(contacts.id, contact.id))
    }
  }))
