/**
 * Order access: a customer hears about an order only when the chat proves it is theirs (their own orders, their
 * WhatsApp number on the order, or its number with the phone or email on it), and guessing stops. (What the sales
 * agent says about someone's order is the `orders` eval.)
 */
import {
  checkOrder,
  contactIdentities,
  contacts,
  conversations,
  getDb,
  getWorkspace,
  inArray,
  inboxes,
  notifications,
  ORDER_CHECK_LIMITS,
  orderItems,
  orders,
  ordersForChat,
  sql,
} from '@harbor/db'
import { describe, expect, it } from 'vitest'
import { inDevShop } from './shop.ts'

const digits = () => String(Math.floor(Math.random() * 1e8)).padStart(8, '0')

/**
 * A buyer with an order on a random phone, a stranger, and the buyer again on WhatsApp under that phone; `fn` gets
 * them, a way to open a chat, to place another order, and to see whether a chat lists an order.
 */
function withBuyer(
  fn: (t: {
    phone: string
    buyer: string
    stranger: string
    onWhatsApp: string
    order: { id: string; number: number }
    chat: (contactId: string) => Promise<string>
    newOrder: () => Promise<{ id: string; number: number }>
    sees: (conversationId: string, contactId: string, orderId: string) => Promise<boolean>
  }) => Promise<void>,
) {
  return inDevShop(async () => {
    const db = getDb()
    const { currency } = await getWorkspace(db)
    const [inbox] = await db.select({ id: inboxes.id }).from(inboxes).limit(1)
    if (!inbox) throw new Error('The dev shop needs an inbox')
    const made: string[] = []
    const contact = async (name: string, whatsapp?: string) => {
      const [c] = await db.insert(contacts).values({ name }).returning({ id: contacts.id })
      if (!c) throw new Error('No contact')
      made.push(c.id)
      if (whatsapp)
        await db.insert(contactIdentities).values({ contactId: c.id, channel: 'whatsapp', externalId: whatsapp })
      return c.id
    }
    const phone = `98${digits()}`
    try {
      const buyer = await contact('Test buyer')
      const newOrder = async () => {
        const [{ next = 1 } = {}] = await db
          .select({ next: sql`coalesce(max(${orders.number}), 1000) + 1`.mapWith(Number) })
          .from(orders)
        const [o] = await db
          .insert(orders)
          .values({
            number: next,
            contactId: buyer,
            currency,
            subtotal: 3500,
            total: 3500,
            customerName: 'Sita',
            phone,
            address: 'Jhamsikhel Marg 12',
            city: 'Lalitpur',
            createdBy: 'ai',
          })
          .returning({ id: orders.id, number: orders.number })
        if (!o) throw new Error('No order')
        await db.insert(orderItems).values({
          orderId: o.id,
          productName: 'Test Pashmina Shawl',
          variantLabel: 'Default',
          unitPrice: 3500,
          quantity: 1,
        })
        return o
      }
      await fn({
        phone,
        buyer,
        stranger: await contact('Test stranger'),
        onWhatsApp: await contact('Test buyer on WhatsApp', `977${phone}`),
        order: await newOrder(),
        newOrder,
        chat: async (contactId) => {
          const [c] = await db
            .insert(conversations)
            .values({ inboxId: inbox.id, contactId })
            .returning({ id: conversations.id })
          if (!c) throw new Error('No chat')
          return c.id
        },
        sees: async (conversationId, contactId, orderId) =>
          (await ordersForChat(db, { conversationId, contactId, limit: 20 })).some((o) => o.id === orderId),
      })
    } finally {
      await db.delete(orders).where(inArray(orders.contactId, made))
      await db.delete(conversations).where(inArray(conversations.contactId, made))
      await db.delete(contacts).where(inArray(contacts.id, made))
    }
  })
}

describe('which orders a chat lists', () => {
  it("lists the customer's own orders, not someone else's", () =>
    withBuyer(async ({ buyer, stranger, order, chat, sees }) => {
      expect(await sees(await chat(buyer), buyer, order.id)).toBe(true)
      expect(await sees(await chat(stranger), stranger, order.id)).toBe(false)
    }))

  it('lists an order whose phone is the WhatsApp number of the chat', () =>
    withBuyer(async ({ onWhatsApp, order, chat, sees }) => {
      expect(await sees(await chat(onWhatsApp), onWhatsApp, order.id)).toBe(true)
    }))
})

describe('opening an order by its number and phone', () => {
  it('a wrong phone opens nothing and says how many tries are left', () =>
    withBuyer(async ({ stranger, order, chat }) => {
      const wrong = await checkOrder(getDb(), {
        conversationId: await chat(stranger),
        orderNumber: order.number,
        phone: '9800000001',
      })
      expect(wrong).toMatchObject({ result: 'no-match', triesLeft: 2 })
    }))

  it('the right phone, written differently, opens it in that chat only', () =>
    withBuyer(async ({ phone, stranger, order, chat, sees }) => {
      const here = await chat(stranger)
      const right = await checkOrder(getDb(), {
        conversationId: here,
        orderNumber: order.number,
        phone: `+977 ${phone.slice(0, 3)}-${phone.slice(3)}`,
      })
      expect(right.result).toBe('opened')
      expect(await sees(here, stranger, order.id)).toBe(true)
      expect(await sees(await chat(stranger), stranger, order.id)).toBe(false)
    }))

  it('an unknown order number looks like a wrong phone', () =>
    withBuyer(async ({ phone, stranger, chat }) => {
      const missing = await checkOrder(getDb(), { conversationId: await chat(stranger), orderNumber: 999_999, phone })
      expect(missing.result).toBe('no-match')
    }))
})

describe("orders placed on the shop's website", () => {
  const storeOrder = 880_001
  const elsewhere = async (n: number) =>
    n === storeOrder ? { phone: '+977-9812345678', email: 'Asha@Example.com', view: { orderNumber: n } } : null

  it('open with the right phone or email (any case), not a wrong phone', () =>
    withBuyer(async ({ stranger, chat }) => {
      const db = getDb()
      const byPhone = await checkOrder(db, {
        conversationId: await chat(stranger),
        orderNumber: storeOrder,
        phone: '9812345678',
        elsewhere,
      })
      expect(byPhone.result).toBe('opened-elsewhere')
      const byEmail = await checkOrder(db, {
        conversationId: await chat(stranger),
        orderNumber: storeOrder,
        email: ' asha@example.com ',
        elsewhere,
      })
      expect(byEmail.result).toBe('opened-elsewhere')
      const wrong = await checkOrder(db, {
        conversationId: await chat(stranger),
        orderNumber: storeOrder,
        phone: '9800000009',
        elsewhere,
      })
      expect(wrong.result).toBe('no-match')
    }))

  it('our own order number never asks the store', () =>
    withBuyer(async ({ phone, stranger, order, chat }) => {
      let asked = false
      await checkOrder(getDb(), {
        conversationId: await chat(stranger),
        orderNumber: order.number,
        phone,
        elsewhere: async () => {
          asked = true
          return null
        },
      })
      expect(asked).toBe(false)
    }))
})

describe('guessing', () => {
  it(`stops in a chat after ${ORDER_CHECK_LIMITS.perChat} wrong tries, even with the right phone after`, () =>
    withBuyer(async ({ phone, stranger, order, chat }) => {
      const db = getDb()
      const guesser = await chat(stranger)
      const tries = []
      for (let i = 0; i < ORDER_CHECK_LIMITS.perChat; i++)
        tries.push(
          (await checkOrder(db, { conversationId: guesser, orderNumber: order.number, phone: `98${digits()}` })).result,
        )
      expect(tries.at(-1)).toBe('too-many-tries')
      expect((await checkOrder(db, { conversationId: guesser, orderNumber: order.number, phone })).result).toBe(
        'too-many-tries',
      )
    }))

  it(`tells the team after ${ORDER_CHECK_LIMITS.perOrder} wrong tries on an order, which then stays shut`, () =>
    withBuyer(async ({ phone, stranger, chat, newOrder }) => {
      const db = getDb()
      const order = await newOrder()
      for (let i = 0; i < ORDER_CHECK_LIMITS.perOrder; i++)
        await checkOrder(db, {
          conversationId: await chat(stranger),
          orderNumber: order.number,
          phone: `98${digits()}`,
        })
      const [told] = await db
        .select({ n: sql`count(*)::int`.mapWith(Number) })
        .from(notifications)
        .where(inArray(notifications.orderId, [order.id]))
      expect(told?.n ?? 0).toBeGreaterThan(0)
      const locked = await checkOrder(db, { conversationId: await chat(stranger), orderNumber: order.number, phone })
      expect(locked.result).toBe('locked')
    }))
})
