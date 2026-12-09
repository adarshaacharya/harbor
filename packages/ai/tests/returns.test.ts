/**
 * Returns, the facts code keeps whatever the agent decides: only the customer's own sent orders, never more than was
 * bought, nothing twice. (Whether the sales agent runs returns by the shop's rules is the `returns` eval.)
 */
import { contacts, conversations, getDb, getWorkspace, inArray, inboxes, orderItems, orders, sql } from '@harbor/db'
import { expect, it } from 'vitest'
import { ReturnProblem, returnableOrder, startReturn } from '../src/returns.ts'
import { inDevShop } from './shop.ts'

const DAY = 86_400_000
const START = { reason: 'too small', wants: 'exchange' as const, fitsRules: true, judgment: 'test' }

type Ctx = { conversationId: string; contactId: string }

/**
 * A buyer's chat; `order` places one of theirs with one line of 2,400 each, sent `daysAgo` days ago (null: not sent);
 * `other` is a chat with someone else.
 */
function withBuyer(
  fn: (t: {
    ctx: Ctx
    order: (daysAgo: number | null, quantity?: number) => Promise<{ number: number; lineId: string }>
    other: () => Promise<Ctx>
  }) => Promise<void>,
) {
  return inDevShop(async () => {
    const db = getDb()
    const { currency } = await getWorkspace(db)
    const [inbox] = await db.select({ id: inboxes.id }).from(inboxes).limit(1)
    if (!inbox) throw new Error('The dev shop needs an inbox')
    const made: string[] = []
    const chat = async (name: string): Promise<Ctx> => {
      const [contact] = await db.insert(contacts).values({ name }).returning({ id: contacts.id })
      if (!contact) throw new Error('No contact')
      made.push(contact.id)
      const [c] = await db
        .insert(conversations)
        .values({ inboxId: inbox.id, contactId: contact.id })
        .returning({ id: conversations.id })
      if (!c) throw new Error('No chat')
      return { conversationId: c.id, contactId: contact.id }
    }
    try {
      const ctx = await chat('Test returns buyer')
      await fn({
        ctx,
        other: () => chat('Test returns stranger'),
        order: async (daysAgo, quantity = 1) => {
          const [{ next = 1 } = {}] = await db
            .select({ next: sql`coalesce(max(${orders.number}), 1000) + 1`.mapWith(Number) })
            .from(orders)
          const [o] = await db
            .insert(orders)
            .values({
              number: next,
              contactId: ctx.contactId,
              currency,
              subtotal: 2400 * quantity,
              total: 2400 * quantity,
              customerName: 'Test',
              phone: '9800000000',
              address: 'Test street',
              createdBy: 'ai',
              status: daysAgo === null ? 'confirmed' : 'fulfilled',
              fulfilledAt: daysAgo === null ? null : new Date(Date.now() - daysAgo * DAY),
            })
            .returning({ id: orders.id, number: orders.number })
          if (!o) throw new Error('No order')
          const [line] = await db
            .insert(orderItems)
            .values({ orderId: o.id, productName: 'Test Cotton Kurta', variantLabel: 'M', unitPrice: 2400, quantity })
            .returning({ id: orderItems.id })
          if (!line) throw new Error('No line')
          return { number: o.number, lineId: line.id }
        },
      })
    } finally {
      await db.delete(conversations).where(inArray(conversations.contactId, made))
      await db.delete(orders).where(inArray(orders.contactId, made))
      await db.delete(contacts).where(inArray(contacts.id, made))
    }
  })
}

const refused = (p: Promise<unknown>) => expect(p).rejects.toBeInstanceOf(ReturnProblem)

it("works out the customer's own sent order: days since sent and how many can go back", () =>
  withBuyer(async ({ ctx, order }) => {
    const two = await order(3, 2)
    const facts = await returnableOrder(getDb(), ctx, two.number)
    if ('problem' in facts) throw new Error(facts.problem)
    expect(facts.daysSinceShipped).toBe(3)
    expect(facts.lines[0]?.returnable).toBe(2)
  }))

it('refuses to take back more than was bought', () =>
  withBuyer(async ({ ctx, order }) => {
    const two = await order(3, 2)
    await refused(
      startReturn(getDb(), ctx, { ...START, orderNumber: two.number, items: [{ key: two.lineId, quantity: 3 }] }),
    )
  }))

it('takes one back at what it cost, then only the rest can go back', () =>
  withBuyer(async ({ ctx, order }) => {
    const db = getDb()
    const two = await order(3, 2)
    const started = await startReturn(db, ctx, {
      ...START,
      orderNumber: two.number,
      items: [{ key: two.lineId, quantity: 1 }],
    })
    expect(started.row.amount).toBe(2400)
    const again = await returnableOrder(db, ctx, two.number)
    if ('problem' in again) throw new Error(again.problem)
    expect(again.lines[0]?.returnable).toBe(1)
  }))

it('refuses a return on an order not sent yet', () =>
  withBuyer(async ({ ctx, order }) => {
    const unsent = await order(null)
    await refused(
      startReturn(getDb(), ctx, { ...START, orderNumber: unsent.number, items: [{ key: unsent.lineId, quantity: 1 }] }),
    )
  }))

it("doesn't show someone else's order", () =>
  withBuyer(async ({ order, other }) => {
    const two = await order(3, 2)
    expect('problem' in (await returnableOrder(getDb(), await other(), two.number))).toBe(true)
  }))
