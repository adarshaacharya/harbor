/**
 * The shop's own ways to get paid, the part code keeps: payment options carry the methods that are on and the
 * order's total; "Mark paid" marks the order paid and thanks the customer, "Not received" leaves it unpaid; the AI is
 * told the methods by name but not the account number; an advance before cash on delivery is worked out, asked for
 * and collected in two steps. (What the sales agent says about paying is the `payments` eval.)
 */
import {
  contacts,
  conversations,
  eq,
  getDb,
  getWorkspace,
  inArray,
  inboxes,
  messages,
  orderItems,
  orders,
  paymentMethods,
  requestApproval,
  sql,
  users,
} from '@harbor/db'
import { paymentOptions } from '@harbor/payments/service'
import { advanceFor } from '@harbor/shared'
import { describe, expect, it } from 'vitest'
import { decideApproval } from '../src/approvals.ts'
import { getShopContext } from '../src/shop-context.ts'
import { inDevShop } from './shop.ts'

const ACCOUNT = '0012345678901'
const PERCENT = { type: 'percent' as const, value: 20, minTotal: null }

type Shop = {
  /** A chat with the test customer and an order of 3,500 in it. */
  order: () => Promise<{ id: string; conversationId: string }>
  /** The team's answer to a payment check card ("Mark paid" / "Not received"), `expected` the amount asked for. */
  answer: (o: { id: string; conversationId: string }, approve: boolean, expected?: number) => Promise<unknown>
  addMethod: (values: typeof paymentMethods.$inferInsert) => Promise<void>
  /** What was queued to send to customers. */
  sent: string[]
}

/** The shop with a bank account, a QR code and a cash method that is off; all removed after. */
function withPayments(fn: (shop: Shop) => Promise<void>) {
  return inDevShop(async () => {
    const db = getDb()
    const { currency } = await getWorkspace(db)
    const [inbox] = await db.select({ id: inboxes.id }).from(inboxes).limit(1)
    const [teammate] = await db.select({ id: users.id, name: users.name }).from(users).limit(1)
    if (!inbox || !teammate) throw new Error('The dev shop needs an inbox and a teammate')
    const [contact] = await db.insert(contacts).values({ name: 'Test payer' }).returning({ id: contacts.id })
    if (!contact) throw new Error('No contact')
    const methods: string[] = []
    const sent: string[] = []
    const queue = { send: async (_name: string, data: object) => void sent.push(JSON.stringify(data)) }
    const addMethod = async (values: typeof paymentMethods.$inferInsert) => {
      const [m] = await db.insert(paymentMethods).values(values).returning({ id: paymentMethods.id })
      if (m) methods.push(m.id)
    }
    try {
      await addMethod({ kind: 'bank', name: 'Test Bank', holder: 'Sita Traders', account: ACCOUNT })
      await addMethod({
        kind: 'qr',
        name: 'Scan to pay',
        instructions: 'Scan with any wallet app',
        qrImage: '/uploads/test-qr.png',
      })
      await addMethod({ kind: 'cash', name: 'Test cash (off)', instructions: '', enabled: false })
      await fn({
        sent,
        addMethod,
        order: async () => {
          const [chat] = await db
            .insert(conversations)
            .values({ inboxId: inbox.id, contactId: contact.id })
            .returning({ id: conversations.id })
          if (!chat) throw new Error('No chat')
          const [{ next = 1 } = {}] = await db
            .select({ next: sql`coalesce(max(${orders.number}), 1000) + 1`.mapWith(Number) })
            .from(orders)
          const [o] = await db
            .insert(orders)
            .values({
              number: next,
              contactId: contact.id,
              conversationId: chat.id,
              currency,
              subtotal: 3500,
              total: 3500,
              createdBy: 'ai',
            })
            .returning({ id: orders.id })
          if (!o) throw new Error('No order')
          await db
            .insert(orderItems)
            .values({ orderId: o.id, productName: 'Test Kurta', variantLabel: 'Default', unitPrice: 3500, quantity: 1 })
          return { id: o.id, conversationId: chat.id }
        },
        answer: async (o, approve, expected) => {
          const card = await requestApproval(db, {
            kind: 'payment_check',
            conversationId: o.conversationId,
            summary: 'Mark paid?',
            payload: { orderId: o.id, ...(expected ? { expected } : {}) },
          })
          if (!card) throw new Error('No approval')
          return decideApproval(db, queue, card.id, { ...teammate, money: true }, { approve })
        },
      })
    } finally {
      await db.delete(orders).where(eq(orders.contactId, contact.id))
      await db.delete(conversations).where(eq(conversations.contactId, contact.id))
      await db.delete(contacts).where(eq(contacts.id, contact.id))
      if (methods.length) await db.delete(paymentMethods).where(inArray(paymentMethods.id, methods))
    }
  })
}

const payment = async (id: string) => {
  const [o] = await getDb()
    .select({ status: orders.paymentStatus, paid: orders.amountPaid })
    .from(orders)
    .where(eq(orders.id, id))
  return o
}
const lastMessage = async (conversationId: string) =>
  (
    await getDb()
      .select({ content: messages.content })
      .from(messages)
      .where(eq(messages.conversationId, conversationId))
      .orderBy(sql`${messages.createdAt} desc`)
      .limit(1)
  )[0]?.content

describe('payment options', () => {
  it('list the methods that are on, not the ones off, with the order total', () =>
    withPayments(async ({ order }) => {
      const options = await paymentOptions(getDb(), (await order()).id)
      const names = options.methods.map((m) => m.name)
      expect(names).toContain('Test Bank')
      expect(names).toContain('Scan to pay')
      expect(names).not.toContain('Test cash (off)')
      expect(options.order.total).toBe(3500)
    }))
})

describe('the team checks a payment', () => {
  it('"Not received" leaves the order unpaid', () =>
    withPayments(async ({ order, answer }) => {
      const o = await order()
      await answer(o, false)
      expect((await payment(o.id))?.status).not.toBe('paid')
    }))

  it('"Mark paid" marks the order paid and thanks the customer', () =>
    withPayments(async ({ order, answer, sent }) => {
      const o = await order()
      await answer(o, true)
      expect((await payment(o.id))?.status).toBe('paid')
      expect(await lastMessage(o.conversationId)).toContain('received')
      expect(sent.length).toBeGreaterThan(0)
    }))
})

describe('what the AI is told', () => {
  it('names the methods set up in Payments, not the account number', () =>
    withPayments(async () => {
      const line = (await getShopContext(getDb())).details.find((d) => d.key === 'payments')?.value ?? ''
      expect(line).toContain('Test Bank')
      expect(line).toContain('Scan to pay')
      expect(line).not.toContain(ACCOUNT)
    }))
})

describe('an advance before cash on delivery', () => {
  it('is a share or a fixed amount, none under the minimum or as big as the order', () => {
    expect(advanceFor(3450, PERCENT)).toBe(690)
    expect(advanceFor(3500, { type: 'fixed', value: 500, minTotal: null })).toBe(500)
    expect(advanceFor(3500, { ...PERCENT, minTotal: 5000 })).toBeNull()
    expect(advanceFor(400, { type: 'fixed', value: 500, minTotal: null })).toBeNull()
  })

  it('is asked for first, then the rest, and the customer hears what is left', () =>
    withPayments(async ({ order, answer, addMethod }) => {
      const db = getDb()
      await addMethod({ kind: 'cash', name: 'Test COD', advance: PERCENT })
      const o = await order()
      const before = await paymentOptions(db, o.id)
      expect(before.advance).toBe(700)
      expect(before.order.due).toBe(3500)

      await answer(o, true, 700)
      expect(await payment(o.id)).toEqual({ status: 'partial', paid: 700 })
      expect(await lastMessage(o.conversationId)).toContain('2,800')
      const later = await paymentOptions(db, o.id)
      expect(later.advance).toBeNull()
      expect(later.order.due).toBe(2800)

      await answer(o, true, 2800)
      expect((await payment(o.id))?.status).toBe('paid')
    }))
})
