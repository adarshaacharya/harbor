/**
 * Changing an order after it's placed, in code: the order rules (stock swapped one for one, nothing past the stock,
 * no change once a courier has it, money paid over the new total owed back), and the change-order tool's checks
 * around the customer's yes. Whether the customer said yes is a model's call (the order-changes eval); here it is
 * stubbed, so only our code runs. Made-up customers and orders in the dev shop, removed after; stock put back.
 */
import { RequestContext } from '@mastra/core/request-context'
import {
  aiSettings,
  approvals,
  changeOrder,
  confirmOrder,
  contacts,
  conversations,
  eq,
  getAiSettings,
  getDb,
  inArray,
  inboxes,
  messages,
  notifications,
  OrderError,
  orderEvents,
  orders,
  placeOrder,
  previewOrderChange,
  productVariants,
  sql,
} from '@omni/db'
import { afterEach, expect, it, vi } from 'vitest'
import { judge } from '../src/guardrails/second-opinion.ts'
import { changeOrderTool } from '../src/order-tools.ts'
import { inDevShop } from './shop.ts'

// The customer's yes is judged by a model: stubbed (the whole module, so no model is ever reached), and each test
// says what it answered.
vi.mock('../src/guardrails/second-opinion.ts', () => {
  const noModel = async () => {
    throw new Error('No model calls in tests')
  }
  return {
    UNSURE: [0.15, 0.85],
    isUnsure: () => false,
    secondOpinion: noModel,
    decisionsOpinion: noModel,
    judge: vi.fn(async () => false),
  }
})
const customerSaysYes = (yes: boolean) => vi.mocked(judge).mockResolvedValue(yes)
afterEach(() => vi.mocked(judge).mockReset())

const AGENT = { ai: true as const, name: 'the sales agent' }
type Who = { contactId: string; conversationId: string }
type ToolResult = { ok: boolean; status?: string; note: string; changes?: string[] }

/**
 * A product of the shop's own with two options, 4+ in stock each, and made-up customers with orders of its first
 * option. Everything made is removed after, and the stock and the shop's permissions put back.
 */
function inShopWithOrders(fn: (shop: Awaited<ReturnType<typeof fixture>>) => Promise<void>) {
  return inDevShop(async () => {
    const shop = await fixture()
    try {
      await fn(shop)
    } finally {
      await shop.cleanUp()
    }
  })
}

async function fixture() {
  const db = getDb()
  const { rows } = await db.execute<{ a: string; b: string }>(sql`
    select (array_agg(v.id::text order by v.id))[1] as a, (array_agg(v.id::text order by v.id))[2] as b
    from product_variants v join products p on p.id = v.product_id
    where p.source_id is null and p.external_id is null and p.active and v.stock >= 4
    group by p.id having count(*) >= 2 limit 1`)
  const pick = rows[0]
  if (!pick) throw new Error('The dev shop needs a product with two options, 4+ in stock each')
  const [inbox] = await db.select({ id: inboxes.id }).from(inboxes).limit(1)
  if (!inbox) throw new Error('The dev shop needs an inbox')
  const stockOf = async (id: string) =>
    (await db.select({ stock: productVariants.stock }).from(productVariants).where(eq(productVariants.id, id)))[0]
      ?.stock ?? -1
  const startStock = { a: await stockOf(pick.a), b: await stockOf(pick.b) }
  const { permissions } = await getAiSettings(db)
  const made = { contacts: [] as string[], conversations: [] as string[], orders: [] as string[] }

  const customer = async (name: string): Promise<Who> => {
    const [c] = await db.insert(contacts).values({ name }).returning({ id: contacts.id })
    if (!c) throw new Error('No contact')
    made.contacts.push(c.id)
    const [chat] = await db
      .insert(conversations)
      .values({ inboxId: inbox.id, contactId: c.id })
      .returning({ id: conversations.id })
    if (!chat) throw new Error('No chat')
    made.conversations.push(chat.id)
    return { contactId: c.id, conversationId: chat.id }
  }
  const newOrder = async (who: Who, confirm = true) => {
    const placed = await placeOrder(db, {
      contactId: who.contactId,
      conversationId: who.conversationId,
      createdBy: 'ai',
      items: [{ variantId: pick.a, quantity: 1 }],
      customerName: 'Test Customer',
      phone: '+9779800000000',
      address: 'Jhamsikhel 12',
      city: 'Lalitpur',
      delivery: { fee: 100, rule: 'Inside the valley' },
    })
    made.orders.push(placed.id)
    if (confirm) await confirmOrder(db, placed.id, AGENT)
    const [{ number = 0 } = {}] = await db
      .select({ number: orders.number })
      .from(orders)
      .where(eq(orders.id, placed.id))
    return { id: placed.id, number }
  }
  const say = (conversationId: string, content: string) =>
    db.insert(messages).values({ conversationId, direction: 'inbound', senderType: 'contact', content, status: 'sent' })
  const tool = (who: Who, input: Record<string, unknown>) => {
    const requestContext = new RequestContext([
      ['contactId', who.contactId],
      ['conversationId', who.conversationId],
    ])
    return changeOrderTool.execute?.(input as never, { requestContext } as never) as Promise<ToolResult>
  }
  const payOver = (orderId: string) =>
    db
      .update(orders)
      .set({ amountPaid: sql`${orders.total} + 1000`, paymentStatus: 'paid' })
      .where(eq(orders.id, orderId))
  const orderChanges = (mode: 'auto' | 'ask') =>
    db.update(aiSettings).set({ permissions: { ...permissions, orderChanges: mode } as never })
  const cleanUp = async () => {
    await db.update(aiSettings).set({ permissions: permissions as never })
    if (made.orders.length) await db.delete(orders).where(inArray(orders.id, made.orders))
    if (made.conversations.length) await db.delete(conversations).where(inArray(conversations.id, made.conversations))
    if (made.contacts.length) await db.delete(contacts).where(inArray(contacts.id, made.contacts))
    await db.update(productVariants).set({ stock: startStock.a }).where(eq(productVariants.id, pick.a))
    await db.update(productVariants).set({ stock: startStock.b }).where(eq(productVariants.id, pick.b))
  }
  return { db, pick, stockOf, customer, newOrder, say, tool, payOver, orderChanges, cleanUp }
}

it('swaps stock one for one on a confirmed order, and says what changed', () =>
  inShopWithOrders(async ({ db, pick, stockOf, customer, newOrder }) => {
    const order = await newOrder(await customer('Test Sita'))
    const before = { a: await stockOf(pick.a), b: await stockOf(pick.b) }
    const plan = await changeOrder(db, order.id, AGENT, { items: [{ variantId: pick.b, quantity: 1 }] })
    expect(await stockOf(pick.a)).toBe(before.a + 1)
    expect(await stockOf(pick.b)).toBe(before.b - 1)
    expect(plan.changes.some((c) => c.startsWith('Items:'))).toBe(true)
  }))

it('changes a pending order without touching stock', () =>
  inShopWithOrders(async ({ db, pick, stockOf, customer, newOrder }) => {
    const order = await newOrder(await customer('Test Sita'), false)
    const before = await stockOf(pick.a)
    await changeOrder(db, order.id, AGENT, { items: [{ variantId: pick.a, quantity: 2 }] })
    expect(await stockOf(pick.a)).toBe(before)
  }))

it('never goes past the stock', () =>
  inShopWithOrders(async ({ db, pick, customer, newOrder }) => {
    const order = await newOrder(await customer('Test Sita'))
    const tooMany = await previewOrderChange(db, order.id, { items: [{ variantId: pick.a, quantity: 100_000 }] }).catch(
      (err: Error) => err,
    )
    expect(tooMany).toBeInstanceOf(OrderError)
    expect((tooMany as Error).message).toMatch(/left|stock/)
  }))

it('can’t change an order a courier has', () =>
  inShopWithOrders(async ({ db, customer, newOrder }) => {
    const order = await newOrder(await customer('Test Sita'))
    await db.update(orders).set({ courier: 'Pathao', trackingNumber: 'TEST1' }).where(eq(orders.id, order.id))
    const booked = await previewOrderChange(db, order.id, { address: 'Baneshwor' }).catch((err: Error) => err)
    expect(booked).toBeInstanceOf(OrderError)
    expect((booked as Error).message).toMatch(/courier/)
  }))

it('owes back money paid over the new total', () =>
  inShopWithOrders(async ({ db, customer, newOrder, payOver }) => {
    const order = await newOrder(await customer('Test Sita'))
    await payOver(order.id)
    const plan = await previewOrderChange(db, order.id, { delivery: { fee: 0, rule: 'Free' } })
    expect(plan.refundOwed).toBeGreaterThan(0)
  }))

it('changes nothing until the customer says yes, and asks the AI to get it', () =>
  inShopWithOrders(async ({ pick, customer, newOrder, say, tool, orderChanges }) => {
    await orderChanges('auto')
    const who = await customer('Test Ram')
    const order = await newOrder(who)
    await say(who.conversationId, 'Can I get the other option instead?')
    customerSaysYes(false)
    const first = await tool(who, { orderNumber: order.number, items: [{ variantId: pick.b, quantity: 1 }] })
    expect(first.ok).toBe(false)
    expect(first.changes?.length).toBeGreaterThan(0)
    expect(first.note).toMatch(/confirm/)
  }))

it('after their yes, changes the order, keeps their words and tells the team', () =>
  inShopWithOrders(async ({ db, pick, customer, newOrder, say, tool, orderChanges }) => {
    await orderChanges('auto')
    const who = await customer('Test Ram')
    const order = await newOrder(who)
    await say(who.conversationId, 'yes please, do that')
    customerSaysYes(true)
    const done = await tool(who, { orderNumber: order.number, items: [{ variantId: pick.b, quantity: 1 }] })
    expect(done).toMatchObject({ ok: true, status: 'changed' })
    const [last] = await db
      .select({ quote: orderEvents.quote })
      .from(orderEvents)
      .where(eq(orderEvents.orderId, order.id))
      .orderBy(sql`${orderEvents.createdAt} desc`)
      .limit(1)
    expect(last?.quote).toMatch(/yes/i)
    const told = await db
      .select({ body: notifications.body })
      .from(notifications)
      .where(eq(notifications.orderId, order.id))
    expect(told.some((n) => /changed after confirming/.test(n.body))).toBe(true)
  }))

it('refuses another customer’s order', () =>
  inShopWithOrders(async ({ pick, customer, newOrder, tool }) => {
    const order = await newOrder(await customer('Test Ram'))
    const other = await customer('Test Sita')
    const theirs = await tool(other, { orderNumber: order.number, items: [{ variantId: pick.b, quantity: 1 }] })
    expect(theirs.ok).toBe(false)
    expect(theirs.note).toMatch(/not one of/)
  }))

it('asks for the delivery charge of a new address', () =>
  inShopWithOrders(async ({ customer, newOrder, tool }) => {
    const who = await customer('Test Ram')
    const order = await newOrder(who)
    const moved = await tool(who, { orderNumber: order.number, address: 'Bhaktapur Durbar Square', city: 'Bhaktapur' })
    expect(moved.ok).toBe(false)
    expect(moved.note).toMatch(/delivery charge/)
  }))

it('always asks the owner when money goes back, even on Auto', () =>
  inShopWithOrders(async ({ db, pick, customer, newOrder, say, tool, payOver, orderChanges }) => {
    await orderChanges('auto')
    const who = await customer('Test Ram')
    const order = await newOrder(who)
    await payOver(order.id)
    await say(who.conversationId, 'yes change it to the other one')
    customerSaysYes(true)
    const refund = await tool(who, { orderNumber: order.number, items: [{ variantId: pick.b, quantity: 1 }] })
    expect(refund.status).toBe('waiting for the team')
    const [card] = await db
      .select({ summary: approvals.summary })
      .from(approvals)
      .where(eq(approvals.conversationId, who.conversationId))
      .orderBy(sql`${approvals.createdAt} desc`)
      .limit(1)
    expect(card?.summary).toMatch(/refund/)
  }))

it('hands the fourth change by the AI to the team', () =>
  inShopWithOrders(async ({ db, pick, customer, newOrder, tool }) => {
    const who = await customer('Test Ram')
    const order = await newOrder(who)
    for (let i = 0; i < 3; i++)
      await db.insert(orderEvents).values({ orderId: order.id, kind: 'updated', actorType: 'ai' })
    customerSaysYes(true)
    const fourth = await tool(who, { orderNumber: order.number, items: [{ variantId: pick.b, quantity: 2 }] })
    expect(fourth.ok).toBe(false)
    expect(fourth.note).toMatch(/hand over/)
  }))
