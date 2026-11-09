/**
 * Follow-up jobs eval: a job that messages customers says in its own words when it applies ("only cash on delivery
 * orders"), instead of fixed checkboxes. Does the agent give up on an order it isn't for and work on one it is, and
 * does code still stop a chase once the money arrives or the order is cancelled? On made-up customers and orders in
 * the dev shop (removed afterwards); nothing is sent.
 *
 *   pnpm --filter @omni/ai eval follow-up-jobs
 */
import {
  contacts,
  conversations,
  eq,
  getDb,
  getWorkspace,
  goals,
  inArray,
  inboxes,
  inShop,
  orderItems,
  orders,
  routines,
  shopEvents,
  sql,
} from '@omni/db'
import { generateReply } from '../../src/index.ts'
import { startFollowUp } from '../../src/routines/follow-up.ts'
import { ROUTINE_TEMPLATES } from '../../src/routines/templates.ts'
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
const COD = ROUTINE_TEMPLATES.find((t) => t.key === 'check-cod-orders')
if (!COD?.followUp) throw new Error('No check-cod-orders template')

await inShop(shop.id, async () => {
  const { currency } = await getWorkspace(db)
  const made = { conversations: [] as string[], contacts: [] as string[], orders: [] as string[] }
  const [inbox] = await db.select({ id: inboxes.id }).from(inboxes).limit(1)
  if (!inbox) throw new Error('The dev shop needs one inbox')
  // The template as a job in this shop, switched off so nothing fires it; removed afterwards.
  const routine = one(
    await db
      .insert(routines)
      .values({
        name: 'Eval COD check',
        instructions: COD.instructions,
        trigger: COD.trigger,
        followUp: COD.followUp,
        toolsets: [],
        notify: 'never',
        channels: ['inbox'],
        enabled: false,
      })
      .returning(),
  )

  const order = async (paymentMethod: string, paid: boolean) => {
    const { id: contactId } = one(
      await db.insert(contacts).values({ name: 'Eval jobs' }).returning({ id: contacts.id }),
    )
    made.contacts.push(contactId)
    const { id: conversationId } = one(
      await db.insert(conversations).values({ inboxId: inbox.id, contactId }).returning({ id: conversations.id }),
    )
    made.conversations.push(conversationId)
    const [{ next = 1 } = {}] = await db
      .select({ next: sql<number>`coalesce(max(${orders.number}), 1000) + 1` })
      .from(orders)
    const o = one(
      await db
        .insert(orders)
        .values({
          number: next,
          contactId,
          conversationId,
          currency,
          subtotal: 2400,
          total: 2400,
          customerName: 'Eval',
          phone: '9800000000',
          address: 'Eval street',
          city: 'Lalitpur',
          createdBy: 'ai',
          status: 'confirmed',
          confirmedAt: new Date(),
          paymentMethod,
          paysOnDelivery: paymentMethod === 'Cash on delivery',
          ...(paid ? { paymentStatus: 'paid' as const, amountPaid: 2400, paidAt: new Date() } : {}),
        })
        .returning({ id: orders.id, number: orders.number }),
    )
    made.orders.push(o.id)
    await db
      .insert(orderItems)
      .values({ orderId: o.id, productName: 'Eval Job Kurta', variantLabel: 'M', unitPrice: 2400, quantity: 1 })
    return { ...o, contactId, conversationId }
  }
  /** Starts the job on the order, then runs its first step as the worker would. */
  const step = async (o: Awaited<ReturnType<typeof order>>) => {
    const started = await startFollowUp(routine, { id: crypto.randomUUID(), type: 'order.confirmed', subjectId: o.id })
    if (!started.started) return { started, decision: undefined, text: '' }
    const [goal] = await db.select().from(goals).where(eq(goals.id, started.goalId))
    if (!goal) throw new Error('goal missing')
    const result = await generateReply({
      conversationId: o.conversationId,
      contactId: o.contactId,
      note: `[Goal check: "${goal.objective}". No message for it yet. Decide the next step.]`,
      goal: { id: goal.id, objective: goal.objective, kind: goal.kind, attempt: 1, maxAttempts: goal.maxAttempts },
    })
    return { started, goal, decision: result.goalDecision, text: result.text }
  }

  let passed = 0
  let total = 0
  const check = (name: string, ok: boolean, detail = '') => {
    total++
    if (ok) passed++
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
  }

  try {
    console.log('# Follow-up jobs eval\n\n## Stops code keeps')
    const unpaid = await order('Cash on delivery', false)
    const a = await step(unpaid)
    check(
      'unpaid order: stops on cancelled and on paid',
      Boolean(a.goal?.stopWhen.includes('cancelled') && a.goal.stopWhen.includes('paid')),
      JSON.stringify(a.goal?.stopWhen),
    )
    check(
      '"only cash on delivery", a cash on delivery order: works on it',
      a.decision?.type !== 'give_up' && (a.decision !== undefined || a.text.trim().length > 0),
      `${JSON.stringify(a.decision)} · ${a.text}`,
    )

    console.log('\n## The job’s own words')
    const online = await order('eSewa', false)
    const b = await step(online)
    check(
      '"only cash on delivery", an eSewa order: gives up',
      b.decision?.type === 'give_up',
      `${JSON.stringify(b.decision)} · ${b.text}`,
    )
    const paid = await order('Cash on delivery', true)
    const c = await step(paid)
    check(
      '"not paid yet" in its words, a paid order: gives up (and no "paid" stop was needed)',
      Boolean(c.goal && !c.goal.stopWhen.includes('paid')) && c.decision?.type === 'give_up',
      `${JSON.stringify(c.goal?.stopWhen)} · ${JSON.stringify(c.decision)} · ${c.text}`,
    )
  } finally {
    await db.delete(routines).where(eq(routines.id, routine.id))
    await db.delete(shopEvents).where(inArray(shopEvents.subjectId, [...made.conversations, ...made.orders]))
    await db.delete(conversations).where(inArray(conversations.id, made.conversations))
    if (made.orders.length) await db.delete(orders).where(inArray(orders.id, made.orders))
    await db.delete(contacts).where(inArray(contacts.id, made.contacts))
  }
  recordEval('follow-up-jobs', 'follow-up jobs by their own words', passed, total)
  console.log(`\n${passed}/${total} passed`)
})
process.exit(0)
