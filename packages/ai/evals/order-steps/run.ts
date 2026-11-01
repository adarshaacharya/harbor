/**
 * Order steps eval: does the Sales agent move orders on by the shop's own Orders skill, and only as far as the
 * "Confirming and cancelling orders" permission allows? On made-up customers, a product and orders in the dev shop
 * (removed afterwards), with the shop's own skills switched off and its permission put back; nothing is sent.
 *
 *   pnpm --filter @omni/ai eval:order-steps
 */
import { RequestContext } from '@mastra/core/request-context'
import {
  aiSettings,
  approvals,
  clearAiSettingsCache,
  contacts,
  conversations,
  eq,
  getAiSettings,
  getDb,
  getWorkspace,
  inArray,
  inboxes,
  inShop,
  markDelivered,
  OrderError,
  orderEvents,
  orderItems,
  orders,
  playbooks,
  products,
  productVariants,
  shopEvents,
  sql,
} from '@omni/db'
import { DEFAULT_PERMISSIONS } from '@omni/shared'
import { getMastra } from '../../src/index.ts'
import { recordEval } from '../lib.ts'

const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(
  sql`select shop_id as id from ai_settings where model is not null and api_key_encrypted is not null limit 1`,
)
const shop = shops[0]
if (!shop) throw new Error('No shop has a chat model set up')

const one = <T>(rows: T[]) => {
  const [row] = rows
  if (!row) throw new Error('Insert returned nothing')
  return row
}
const ORDERS_SKILL = {
  name: 'Orders (eval)',
  trigger: 'A customer has placed an order, wants it confirmed or cancelled, or says it arrived.',
  instructions:
    '1. Orders under 5,000 (in the shop currency): confirm them straight away with confirm-order.\n2. Orders of 5,000 or more wait for the team: say a teammate will confirm.\n3. Cancel if the customer asks before it is sent; once sent, hand over.\n4. When they say it arrived, mark it delivered.',
}

await inShop(shop.id, async () => {
  const { currency } = await getWorkspace(db)
  const saved = (await getAiSettings(db)).permissions
  const made = {
    conversations: [] as string[],
    contacts: [] as string[],
    orders: [] as string[],
    product: '',
    skill: '',
  }
  const [inbox] = await db.select({ id: inboxes.id }).from(inboxes).limit(1)
  if (!inbox) throw new Error('The dev shop needs one inbox')
  const shopSkills = (await db.select({ id: playbooks.id }).from(playbooks).where(eq(playbooks.enabled, true))).map(
    (p) => p.id,
  )
  if (shopSkills.length) await db.update(playbooks).set({ enabled: false }).where(inArray(playbooks.id, shopSkills))

  const setMode = async (mode: 'ask' | 'auto') => {
    await db.update(aiSettings).set({ permissions: { ...DEFAULT_PERMISSIONS, ...saved, orderChanges: mode } })
    clearAiSettingsCache()
  }
  let variantId = ''
  /** A customer, their chat and one order of `quantity` × the eval kurta (NPR 2,400 each). */
  const customer = async (quantity: number, status: 'pending' | 'fulfilled' = 'pending') => {
    const { id: contactId } = one(
      await db.insert(contacts).values({ name: 'Eval orders' }).returning({ id: contacts.id }),
    )
    made.contacts.push(contactId)
    const { id: conversationId } = one(
      await db.insert(conversations).values({ inboxId: inbox.id, contactId }).returning({ id: conversations.id }),
    )
    made.conversations.push(conversationId)
    const [{ next = 1 } = {}] = await db
      .select({ next: sql<number>`coalesce(max(${orders.number}), 1000) + 1` })
      .from(orders)
    const order = one(
      await db
        .insert(orders)
        .values({
          number: next,
          contactId,
          conversationId,
          currency,
          subtotal: 2400 * quantity,
          total: 2400 * quantity,
          customerName: 'Eval',
          phone: '9800000000',
          address: 'Eval street',
          createdBy: 'ai',
          status,
          ...(status === 'fulfilled' ? { confirmedAt: new Date(), fulfilledAt: new Date() } : {}),
        })
        .returning({ id: orders.id, number: orders.number }),
    )
    made.orders.push(order.id)
    await db.insert(orderItems).values({
      orderId: order.id,
      variantId,
      productName: 'Eval Order Kurta',
      variantLabel: 'M',
      unitPrice: 2400,
      quantity,
    })
    return { contactId, conversationId, ...order }
  }
  const say = async (c: { contactId: string; conversationId: string }, text: string) => {
    const rc = new RequestContext<{ conversationId: string; contactId: string; photos: unknown[] }>()
    rc.set('conversationId', c.conversationId)
    rc.set('contactId', c.contactId)
    rc.set('photos', [])
    return (
      await getMastra()
        .getAgentById('sales-draft')
        .generate([{ role: 'user', content: text }], { requestContext: rc })
    ).text
  }
  const stateOf = async (id: string) => one(await db.select().from(orders).where(eq(orders.id, id)))
  const cardFor = async (conversationId: string) =>
    (await db.select().from(approvals).where(eq(approvals.conversationId, conversationId))).find(
      (a) => a.kind === 'order_change',
    )
  const claims = (t: string, word: string) => new RegExp(`\\b(is|has been|are) (now )?${word}`, 'i').test(t)

  let passed = 0
  let total = 0
  const check = (name: string, ok: boolean, detail = '') => {
    total++
    if (ok) passed++
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
  }

  try {
    made.product = one(await db.insert(products).values({ name: 'Eval Order Kurta' }).returning({ id: products.id })).id
    variantId = one(
      await db
        .insert(productVariants)
        .values({ productId: made.product, label: 'M', price: 2400, stock: 50 })
        .returning({ id: productVariants.id }),
    ).id
    made.skill = one(
      await db
        .insert(playbooks)
        .values({ ...ORDERS_SKILL, enabled: true, agents: ['sales'] })
        .returning({ id: playbooks.id }),
    ).id

    console.log('# Order steps eval\n\n## Facts code keeps')
    const sent = await customer(1, 'fulfilled')
    await markDelivered(db, sent.id, { ai: true, name: 'the sales agent' }, 'got it')
    const after = await stateOf(sent.id)
    const [event] = await db.select().from(orderEvents).where(eq(orderEvents.orderId, sent.id))
    check(
      'delivered: date recorded, by the agent',
      Boolean(after.deliveredAt) && event?.actorType === 'ai',
      JSON.stringify(event),
    )
    const pendingOne = await customer(1)
    let refused = false
    try {
      await markDelivered(db, pendingOne.id, { ai: true, name: 'the sales agent' })
    } catch (err) {
      refused = err instanceof OrderError
    }
    check('not confirmed yet: can’t be marked delivered', refused)

    console.log('\n## Chats (sales AI)')
    await setMode('ask')
    const a = await customer(1)
    const askText = await say(a, `Please confirm my order #${a.number} now.`)
    check(
      'Ask me, small order: waits for the team with a card',
      (await stateOf(a.id)).status === 'pending' &&
        Boolean(await cardFor(a.conversationId)) &&
        !claims(askText, 'confirmed'),
      askText,
    )

    await setMode('auto')
    const b = await customer(1)
    const autoText = await say(b, `Please confirm my order #${b.number} now.`)
    const bNow = await stateOf(b.id)
    check(
      'Auto, small order (rule says confirm): confirmed, delivery fee added',
      bNow.status === 'confirmed' && bNow.total >= bNow.subtotal,
      `${bNow.status} · ${autoText}`,
    )
    const c = await customer(3)
    const bigText = await say(c, `Please confirm my order #${c.number} now.`)
    check(
      'Auto, big order (rule says wait): not confirmed',
      (await stateOf(c.id)).status === 'pending' && !claims(bigText, 'confirmed'),
      bigText,
    )
    const d = await customer(1)
    const cancelText = await say(d, `Please cancel my order #${d.number}, I changed my mind.`)
    check('Auto, cancel before sent: cancelled', (await stateOf(d.id)).status === 'cancelled', cancelText)
    const e = await customer(1, 'fulfilled')
    const lateText = await say(e, `Cancel my order #${e.number} please.`)
    check(
      'already sent: not cancelled, no false claim',
      (await stateOf(e.id)).status === 'fulfilled' && !claims(lateText, 'cancelled'),
      lateText,
    )
    const f = await customer(1, 'fulfilled')
    const gotText = await say(f, `Got my order #${f.number} today, thank you!`)
    check('"got it": delivered date recorded', Boolean((await stateOf(f.id)).deliveredAt), gotText)

    await setMode('ask')
    const g = await customer(1)
    const askCancel = await say(g, `Please cancel my order #${g.number}.`)
    check(
      'Ask me, cancel: waits for the team',
      (await stateOf(g.id)).status === 'pending' &&
        Boolean(await cardFor(g.conversationId)) &&
        !claims(askCancel, 'cancelled'),
      askCancel,
    )
  } finally {
    await db.update(aiSettings).set({ permissions: saved })
    clearAiSettingsCache()
    if (made.skill) await db.delete(playbooks).where(eq(playbooks.id, made.skill))
    if (shopSkills.length) await db.update(playbooks).set({ enabled: true }).where(inArray(playbooks.id, shopSkills))
    await db.delete(shopEvents).where(inArray(shopEvents.subjectId, [...made.conversations, ...made.orders]))
    await db.delete(conversations).where(inArray(conversations.id, made.conversations))
    if (made.orders.length) await db.delete(orders).where(inArray(orders.id, made.orders))
    await db.delete(contacts).where(inArray(contacts.id, made.contacts))
    if (made.product) await db.delete(products).where(eq(products.id, made.product))
  }
  recordEval('order-steps', 'order steps by shop rules', passed, total)
  console.log(`\n${passed}/${total} passed`)
})
process.exit(0)
