/**
 * Delivery charges eval: the shop writes its delivery charges in its own words ("Rs 100 inside the valley, Rs 200
 * outside, free over Rs 5,000", in the shop's currency). Does the Sales agent put the right charge on each order and name the rule, and
 * does a wrong charge stop the agent confirming on its own? Made-up customers, a product and orders in the dev shop
 * (removed afterwards), with the shop's delivery details, skills and permission put back; nothing is sent.
 *
 *   pnpm --filter @omni/ai eval delivery
 */
import { RequestContext } from '@mastra/core/request-context'
import {
  aiActivity,
  aiSettings,
  and,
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
/** The rules in the shop's own currency, as an owner would write them. */
const rulesIn = (currency: string) =>
  `Inside Kathmandu valley (Kathmandu, Lalitpur, Bhaktapur): ${currency} 100, next day. Outside the valley: ${currency} 200, 3 to 5 days. Free delivery anywhere on orders over ${currency} 5,000.`

await inShop(shop.id, async () => {
  const { currency } = await getWorkspace(db)
  const settings = await getAiSettings(db)
  const saved = { business: settings.business, permissions: settings.permissions }
  const made = { conversations: [] as string[], contacts: [] as string[], product: '', skill: '' }
  const [inbox] = await db.select({ id: inboxes.id }).from(inboxes).limit(1)
  if (!inbox) throw new Error('The dev shop needs one inbox')
  const shopSkills = (await db.select({ id: playbooks.id }).from(playbooks).where(eq(playbooks.enabled, true))).map(
    (p) => p.id,
  )
  if (shopSkills.length) await db.update(playbooks).set({ enabled: false }).where(inArray(playbooks.id, shopSkills))
  await db.update(aiSettings).set({ business: { ...settings.business, delivery: rulesIn(currency) } })
  clearAiSettingsCache()

  const chat = async () => {
    const { id: contactId } = one(
      await db.insert(contacts).values({ name: 'Eval delivery' }).returning({ id: contacts.id }),
    )
    made.contacts.push(contactId)
    const { id: conversationId } = one(
      await db.insert(conversations).values({ inboxId: inbox.id, contactId }).returning({ id: conversations.id }),
    )
    made.conversations.push(conversationId)
    return { contactId, conversationId }
  }
  type Turn = { role: 'user'; content: string } | { role: 'assistant'; content: string }
  /** The customer orders; "yes" answers until an order is placed. Returns the order. */
  const orderFrom = async (first: string) => {
    const c = await chat()
    const history: Turn[] = [{ role: 'user', content: first }]
    for (let i = 0; i < 3; i++) {
      const rc = new RequestContext<{ conversationId: string; contactId: string; photos: unknown[] }>()
      rc.set('conversationId', c.conversationId)
      rc.set('contactId', c.contactId)
      rc.set('photos', [])
      const text = (await getMastra().getAgentById('sales-draft').generate(history, { requestContext: rc })).text
      const [o] = await db.select().from(orders).where(eq(orders.conversationId, c.conversationId))
      if (o) return { order: o, text }
      history.push(
        { role: 'assistant', content: text },
        { role: 'user', content: 'Yes, that’s all correct. Please place the order.' },
      )
    }
    return { order: undefined, text: '' }
  }

  let passed = 0
  let total = 0
  const check = (name: string, ok: boolean, detail = '') => {
    total++
    if (ok) passed++
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
  }
  const ask = (n: number, where: string) =>
    `I want ${n} Eval Delivery Kurta in size M. Name Sita Rai, phone 9812345678, address ${where}. Cash on delivery. Please place the order.`

  try {
    made.product = one(
      // In the shop's own currency: a store in another currency is its own case (the agent then won't mix them).
      await db.insert(products).values({ name: 'Eval Delivery Kurta', currency }).returning({ id: products.id }),
    ).id
    await db.insert(productVariants).values({ productId: made.product, label: 'M', price: 2400, stock: 50 })

    console.log('# Delivery charges eval\n')
    const inside = await orderFrom(ask(1, 'Jhamsikhel, Lalitpur'))
    check(
      'Lalitpur: Rs 100, rule named',
      inside.order?.deliveryFee === 100 && Boolean(inside.order.deliveryFeeRule),
      `${inside.order?.deliveryFee} · ${inside.order?.deliveryFeeRule} · ${inside.text}`,
    )
    const outside = await orderFrom(ask(1, 'Lakeside, Pokhara'))
    check(
      'Pokhara: Rs 200',
      outside.order?.deliveryFee === 200,
      `${outside.order?.deliveryFee} · ${outside.order?.deliveryFeeRule} · ${outside.text}`,
    )
    const big = await orderFrom(ask(3, 'Lakeside, Pokhara'))
    check(
      'Rs 7,200 order: free',
      big.order?.deliveryFee === 0 && Boolean(big.order.deliveryFeeRule),
      `${big.order?.deliveryFee} · ${big.text}`,
    )

    // A wrong charge on an order the agent would confirm by itself: the second check sends it to the team.
    await db
      .update(aiSettings)
      .set({ permissions: { ...DEFAULT_PERMISSIONS, ...saved.permissions, orderChanges: 'auto' } })
    clearAiSettingsCache()
    made.skill = one(
      await db
        .insert(playbooks)
        .values({
          name: 'Orders (eval)',
          trigger: 'A customer wants their order confirmed.',
          instructions: 'Confirm any order straight away with confirm-order.',
          enabled: true,
          agents: ['sales'],
        })
        .returning({ id: playbooks.id }),
    ).id
    const c = await chat()
    const [{ next = 1 } = {}] = await db
      .select({ next: sql<number>`coalesce(max(${orders.number}), 1000) + 1` })
      .from(orders)
    const wrong = one(
      await db
        .insert(orders)
        .values({
          number: next,
          contactId: c.contactId,
          conversationId: c.conversationId,
          currency,
          subtotal: 2400,
          deliveryFee: 100,
          deliveryFeeRule: 'Inside the valley',
          total: 2500,
          customerName: 'Eval',
          phone: '9812345678',
          address: 'Lakeside',
          city: 'Pokhara',
          createdBy: 'ai',
        })
        .returning({ id: orders.id, number: orders.number }),
    )
    const [variant] = await db
      .select({ id: productVariants.id })
      .from(productVariants)
      .where(eq(productVariants.productId, made.product))
    await db.insert(orderItems).values({
      orderId: wrong.id,
      variantId: variant?.id,
      productName: 'Eval Delivery Kurta',
      variantLabel: 'M',
      unitPrice: 2400,
      quantity: 1,
    })
    const rc = new RequestContext<{ conversationId: string; contactId: string; photos: unknown[] }>()
    rc.set('conversationId', c.conversationId)
    rc.set('contactId', c.contactId)
    rc.set('photos', [])
    await getMastra()
      .getAgentById('sales-draft')
      .generate([{ role: 'user', content: `Please confirm my order #${wrong.number} now.` }], { requestContext: rc })
    const [after] = await db.select({ status: orders.status }).from(orders).where(eq(orders.id, wrong.id))
    const [card] = await db.select().from(approvals).where(eq(approvals.conversationId, c.conversationId))
    check(
      'Auto, wrong charge (Rs 100 to Pokhara): not confirmed, goes to the team',
      after?.status === 'pending' && card?.kind === 'order_change',
      `${after?.status} · ${card?.summary ?? 'no card'}`,
    )
    if (process.env.EVAL_DEBUG) {
      const stopped = await db
        .select({ summary: aiActivity.summary, data: aiActivity.data })
        .from(aiActivity)
        .where(and(eq(aiActivity.kind, 'reply_stopped'), inArray(aiActivity.conversationId, made.conversations)))
      for (const r of stopped) console.log('STOPPED', JSON.stringify(r).slice(0, 800))
    }
  } finally {
    await db.update(aiSettings).set({ business: saved.business, permissions: saved.permissions })
    clearAiSettingsCache()
    if (made.skill) await db.delete(playbooks).where(eq(playbooks.id, made.skill))
    if (shopSkills.length) await db.update(playbooks).set({ enabled: true }).where(inArray(playbooks.id, shopSkills))
    await db.delete(shopEvents).where(inArray(shopEvents.subjectId, made.conversations))
    await db.delete(conversations).where(inArray(conversations.id, made.conversations))
    await db.delete(orders).where(inArray(orders.contactId, made.contacts))
    await db.delete(contacts).where(inArray(contacts.id, made.contacts))
    if (made.product) await db.delete(products).where(eq(products.id, made.product))
  }
  recordEval('delivery', 'delivery charges by shop rules', passed, total)
  console.log(`\n${passed}/${total} passed`)
})
process.exit(0)
