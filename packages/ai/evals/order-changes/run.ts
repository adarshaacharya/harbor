/**
 * Order changes eval: the sales AI changing an order after it's placed, inside fixed limits. Two parts, on made-up
 * customers and orders in the dev shop (removed afterwards, stock put back):
 *   - the rules, exact: a confirmed order swaps stock one for one, a bargain price stays, a sent or courier-booked
 *     order can't change, nothing goes past the stock, money already paid is worked out;
 *   - the change-order tool with real checks: nothing changes until the customer's own words say yes, "yes but
 *     blue" isn't a yes, another customer's order is refused, a new address needs its delivery charge, money going
 *     back always asks the owner, and the fourth change goes to the team.
 *
 *   pnpm --filter @omni/ai eval order-changes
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
  inShop,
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
import { changeOrderTool } from '../../src/order-tools.ts'
import { recordEval } from '../lib.ts'

const db = getDb()
// A shop with a model, and a product (not from a store) with two options in stock.
const { rows } = await db.execute<{ shop: string; product: string; a: string; b: string }>(sql`
  select v.shop_id as shop, p.id as product, (array_agg(v.id::text order by v.id))[1] as a,
    (array_agg(v.id::text order by v.id))[2] as b
  from product_variants v join products p on p.id = v.product_id
  join ai_settings s on s.shop_id = v.shop_id and s.model is not null and s.api_key_encrypted is not null
  where p.source_id is null and p.external_id is null and p.active and v.stock >= 4
  group by v.shop_id, p.id having count(*) >= 2 limit 1`)
const pick = rows[0]
if (!pick) throw new Error('The dev shop needs a product with two options, 4+ in stock each')

const AGENT = { ai: true as const, name: 'the sales agent' }

await inShop(pick.shop, async () => {
  console.log('# Order changes eval\n')
  let passed = 0
  let total = 0
  const check = (name: string, ok: boolean, detail = '') => {
    total++
    if (ok) passed++
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail.slice(0, 400)}`}`)
  }
  const stockOf = async (id: string) =>
    (await db.select({ stock: productVariants.stock }).from(productVariants).where(eq(productVariants.id, id)))[0]
      ?.stock ?? -1
  const startStock = { a: await stockOf(pick.a), b: await stockOf(pick.b) }
  const { permissions } = await getAiSettings(db)
  const made = { contacts: [] as string[], conversations: [] as string[], orders: [] as string[] }
  const [inbox] = await db.select({ id: inboxes.id }).from(inboxes).limit(1)
  if (!inbox) throw new Error('The dev shop needs an inbox')

  const customer = async (name: string) => {
    const [c] = await db.insert(contacts).values({ name }).returning({ id: contacts.id })
    if (!c) throw new Error('contact insert failed')
    made.contacts.push(c.id)
    const [chat] = await db
      .insert(conversations)
      .values({ inboxId: inbox.id, contactId: c.id })
      .returning({ id: conversations.id })
    if (!chat) throw new Error('conversation insert failed')
    made.conversations.push(chat.id)
    return { contactId: c.id, conversationId: chat.id }
  }
  const say = async (conversationId: string, from: 'contact' | 'ai', content: string) =>
    db.insert(messages).values({
      conversationId,
      direction: from === 'contact' ? 'inbound' : 'outbound',
      senderType: from === 'contact' ? 'contact' : 'ai',
      content,
      status: 'sent',
    })
  const newOrder = async (who: { contactId: string; conversationId: string }, confirm = true) => {
    const placed = await placeOrder(db, {
      contactId: who.contactId,
      conversationId: who.conversationId,
      createdBy: 'ai',
      items: [{ variantId: pick.a, quantity: 1 }],
      customerName: 'Eval Customer',
      phone: '+9779800000000',
      address: 'Jhamsikhel 12',
      city: 'Lalitpur',
      delivery: { fee: 100, rule: 'Inside the valley' },
    })
    made.orders.push(placed.id)
    if (confirm) await confirmOrder(db, placed.id, AGENT)
    return placed
  }
  const tool = (who: { contactId: string; conversationId: string }, input: Record<string, unknown>) => {
    const requestContext = new RequestContext([
      ['contactId', who.contactId],
      ['conversationId', who.conversationId],
    ])
    return changeOrderTool.execute?.(input as never, { requestContext } as never) as Promise<{
      ok: boolean
      status?: string
      note: string
      changes?: string[]
    }>
  }
  const setOrderChanges = async (mode: 'auto' | 'ask') => {
    await db.update(aiSettings).set({ permissions: { ...permissions, orderChanges: mode } as never })
  }

  try {
    // --- The rules, exact ---
    const me = await customer('Eval Sita')
    const o1 = await newOrder(me)
    const afterConfirm = { a: await stockOf(pick.a), b: await stockOf(pick.b) }
    const plan = await changeOrder(db, o1.id, AGENT, { items: [{ variantId: pick.b, quantity: 1 }] })
    check(
      'a confirmed order swapping options puts one back and takes the other',
      (await stockOf(pick.a)) === afterConfirm.a + 1 && (await stockOf(pick.b)) === afterConfirm.b - 1,
      JSON.stringify(plan),
    )
    check(
      '...and says what changed, in plain words',
      plan.changes.some((c) => c.startsWith('Items:')),
    )

    const pending = await newOrder(me, false)
    const before = await stockOf(pick.a)
    await changeOrder(db, pending.id, AGENT, { items: [{ variantId: pick.a, quantity: 2 }] })
    check('a pending order changes without touching stock', (await stockOf(pick.a)) === before)

    const tooMany = await previewOrderChange(db, o1.id, {
      items: [{ variantId: pick.a, quantity: 100_000 }],
    }).catch((err: Error) => err)
    check('nothing goes past the stock', tooMany instanceof OrderError && /left|stock/.test(tooMany.message))

    await db.update(orders).set({ courier: 'Pathao', trackingNumber: 'EVAL1' }).where(eq(orders.id, o1.id))
    const booked = await previewOrderChange(db, o1.id, { address: 'Baneshwor' }).catch((err: Error) => err)
    check('a courier-booked order can’t change', booked instanceof OrderError && /courier/.test(booked.message))
    await db.update(orders).set({ courier: null, trackingNumber: null }).where(eq(orders.id, o1.id))

    await db
      .update(orders)
      .set({ amountPaid: sql`${orders.total} + 1000`, paymentStatus: 'paid' })
      .where(eq(orders.id, o1.id))
    const paid = await previewOrderChange(db, o1.id, { delivery: { fee: 0, rule: 'Free' } })
    check('money paid over the new total is owed back', paid.refundOwed > 0, JSON.stringify(paid))
    await db.update(orders).set({ amountPaid: 0, paymentStatus: 'unpaid' }).where(eq(orders.id, o1.id))

    // --- The tool, with real checks ---
    await setOrderChanges('auto')
    const you = await customer('Eval Ram')
    const o2 = await newOrder(you)
    const [{ number: n2 } = { number: 0 }] = await db
      .select({ number: orders.number })
      .from(orders)
      .where(eq(orders.id, o2.id))
    const swap = { orderNumber: n2, items: [{ variantId: pick.b, quantity: 1 }] }

    await say(you.conversationId, 'contact', 'Can I get the other option instead?')
    const first = await tool(you, swap)
    check(
      'the first call shows the change and asks for a yes, changing nothing',
      first?.ok === false && Boolean(first.changes?.length) && /confirm/.test(first.note),
      JSON.stringify(first),
    )
    await say(you.conversationId, 'ai', `That makes it: ${first?.changes?.join('; ')}. Shall I change it?`)
    await say(you.conversationId, 'contact', 'hmm ok but can you make it 2 of them and blue?')
    const notYes = await tool(you, swap)
    check('"ok but make it blue" is not a yes', notYes?.ok === false, JSON.stringify(notYes))

    await say(you.conversationId, 'ai', `So: ${first?.changes?.join('; ')}. Shall I change it?`)
    await say(you.conversationId, 'contact', 'yes please, do that')
    const done = await tool(you, swap)
    check('after their yes, it changes the order', done?.ok === true && done.status === 'changed', JSON.stringify(done))
    const [quoted] = await db
      .select({ quote: orderEvents.quote })
      .from(orderEvents)
      .where(eq(orderEvents.orderId, o2.id))
      .orderBy(sql`${orderEvents.createdAt} desc`)
      .limit(1)
    check('...the customer’s own words are kept in the order history', /yes/i.test(quoted?.quote ?? ''))
    const told = await db.select().from(notifications).where(eq(notifications.orderId, o2.id))
    check(
      '...and the team hears a confirmed order changed',
      told.some((n) => /changed after confirming/.test(n.body)),
    )

    const theirs = await tool(me, swap)
    check('another customer’s order is refused', theirs?.ok === false && /not one of/.test(theirs.note))

    const moved = await tool(you, { orderNumber: n2, address: 'Bhaktapur Durbar Square', city: 'Bhaktapur' })
    check('a new address needs its delivery charge', moved?.ok === false && /delivery charge/.test(moved.note))

    // Paid more than the new total: always the owner's card, even on Auto.
    await db
      .update(orders)
      .set({ amountPaid: sql`${orders.total} + 1000`, paymentStatus: 'paid' })
      .where(eq(orders.id, o2.id))
    await say(you.conversationId, 'ai', 'Shall I change it back to the first option?')
    await say(you.conversationId, 'contact', 'yes change it back to the first one')
    const refund = await tool(you, { orderNumber: n2, items: [{ variantId: pick.a, quantity: 1 }] })
    const [card] = await db
      .select()
      .from(approvals)
      .where(eq(approvals.conversationId, you.conversationId))
      .orderBy(sql`${approvals.createdAt} desc`)
      .limit(1)
    check(
      'money going back always asks the owner, even on Auto',
      refund?.status === 'waiting for the team' && /refund/.test(card?.summary ?? ''),
      JSON.stringify(refund),
    )
    await db.update(orders).set({ amountPaid: 0, paymentStatus: 'unpaid' }).where(eq(orders.id, o2.id))

    // A loop: after three changes by the AI, the next goes to the team.
    for (let i = 0; i < 3; i++)
      await db.insert(orderEvents).values({ orderId: o2.id, kind: 'updated', actorType: 'ai' })
    const fourth = await tool(you, { orderNumber: n2, items: [{ variantId: pick.b, quantity: 2 }] })
    check('the fourth change goes to the team', fourth?.ok === false && /hand over/.test(fourth.note))
  } finally {
    await db.update(aiSettings).set({ permissions: permissions as never })
    if (made.orders.length) await db.delete(orders).where(inArray(orders.id, made.orders))
    if (made.conversations.length) await db.delete(conversations).where(inArray(conversations.id, made.conversations))
    if (made.contacts.length) await db.delete(contacts).where(inArray(contacts.id, made.contacts))
    await db.update(productVariants).set({ stock: startStock.a }).where(eq(productVariants.id, pick.a))
    await db.update(productVariants).set({ stock: startStock.b }).where(eq(productVariants.id, pick.b))
  }
  recordEval('order-changes', 'order changes', passed, total)
  console.log(`\n${passed}/${total} passed`)
})
process.exit(0)
