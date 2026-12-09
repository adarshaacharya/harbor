/**
 * find-askers (the back-in-stock routine's tool) finds a chat where a customer asked about a product, and skips one
 * already waiting on an alert. Matching by meaning is off here (no model call): the customer names the product.
 * (Whether the sales agent sets the alert when asked is the `alerts` eval.)
 */
import {
  contacts,
  conversations,
  eq,
  getDb,
  goals,
  inArray,
  inboxes,
  messages,
  products,
  productVariants,
} from '@harbor/db'
import { expect, it, vi } from 'vitest'
import { outreachTools } from '../src/routines/team-tools.ts'
import { inDevShop } from './shop.ts'

vi.mock('../src/embeddings.ts', async (actual) => ({
  ...(await actual<typeof import('../src/embeddings.ts')>()),
  embedQuery: async () => undefined,
}))

type Found = { askers?: { conversationId: string }[] }

it('finds the customer who asked about a product, and skips one already waiting on an alert', () =>
  inDevShop(async () => {
    const db = getDb()
    const [inbox] = await db.select({ id: inboxes.id }).from(inboxes).limit(1)
    if (!inbox) throw new Error('The dev shop needs an inbox')
    const [product] = await db
      .insert(products)
      .values({ name: 'Test Alerts Himalayan Wool Blanket' })
      .returning({ id: products.id, name: products.name })
    if (!product) throw new Error('No product')
    const made: string[] = []
    try {
      const [variant] = await db
        .insert(productVariants)
        .values({ productId: product.id, label: 'Default', price: 3000, stock: 0 })
        .returning({ id: productVariants.id })
      if (!variant) throw new Error('No variant')
      /** A chat where the customer named the product. */
      const asked = async (name: string) => {
        const [contact] = await db.insert(contacts).values({ name }).returning({ id: contacts.id })
        if (!contact) throw new Error('No contact')
        made.push(contact.id)
        const [chat] = await db
          .insert(conversations)
          .values({ inboxId: inbox.id, contactId: contact.id })
          .returning({ id: conversations.id })
        if (!chat) throw new Error('No chat')
        await db.insert(messages).values({
          conversationId: chat.id,
          direction: 'inbound',
          senderType: 'contact',
          content: `Hi, do you have the ${product.name}? I really want one.`,
          status: 'delivered',
        })
        return { contactId: contact.id, conversationId: chat.id }
      }
      const asker = await asked('Test asker')
      const waiting = await asked('Test waiting')
      await db.insert(goals).values({
        kind: 'restock_notice',
        objective: 'Tell them when it is back',
        conversationId: waiting.conversationId,
        contactId: waiting.contactId,
        variantId: variant.id,
        createdBy: 'ai',
      })

      const found = (await outreachTools.findAskers.execute?.(
        { variantId: variant.id, days: 14 },
        {} as never,
      )) as Found
      const chats = found.askers?.map((a) => a.conversationId) ?? []
      expect(chats).toContain(asker.conversationId)
      expect(chats).not.toContain(waiting.conversationId)
    } finally {
      if (made.length) {
        await db.delete(conversations).where(inArray(conversations.contactId, made))
        await db.delete(contacts).where(inArray(contacts.id, made))
      }
      await db.delete(products).where(eq(products.id, product.id))
    }
  }))
