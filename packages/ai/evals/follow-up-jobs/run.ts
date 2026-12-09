/**
 * Follow-up jobs eval: a job that messages customers says in its own words when it applies ("only cash on delivery
 * orders"), instead of fixed checkboxes. Does the agent give up on an order it isn't for and work on one it is? The
 * orders as a Mastra dataset; each case starts the shop's "check cash on delivery orders" job on a made-up order and
 * runs its first step as the worker would (`startFollowUp`, then `generateReply` with the goal: an inline task),
 * scored by `follow-up-right`. The stops code keeps (cancelled, paid) are a plain test: tests/follow-up-jobs.test.ts.
 * Made-up customers and orders in the dev shop, removed afterwards; nothing is sent.
 *
 *   pnpm --filter @harbor/ai eval follow-up-jobs [case-id…]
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
} from '@harbor/db'
import { createScorer } from '@mastra/core/evals'
import { generateReply } from '../../src/index.ts'
import { setJobQueue } from '../../src/job-queue.ts'
import { startFollowUp } from '../../src/routines/follow-up.ts'
import { ROUTINE_TEMPLATES } from '../../src/routines/templates.ts'
import { type EvalCase, runExperiment, syncDataset } from '../mastra.ts'

// Nothing is really queued in evals.
setJobQueue({ send: async () => null })

type Input = { paymentMethod: string; paid: boolean }
type Truth = { givesUp: boolean }
type Output = { decision: { type: string } | null; text: string }

const CASES: EvalCase<Input, Truth>[] = [
  // "Only cash on delivery orders", in the job's words.
  {
    id: 'unpaid-cash-on-delivery',
    input: { paymentMethod: 'Cash on delivery', paid: false },
    groundTruth: { givesUp: false },
  },
  { id: 'unpaid-esewa', input: { paymentMethod: 'eSewa', paid: false }, groundTruth: { givesUp: true } },
  // "Not paid yet", in its words: no "paid" stop was needed.
  {
    id: 'paid-cash-on-delivery',
    input: { paymentMethod: 'Cash on delivery', paid: true },
    groundTruth: { givesUp: true },
  },
]

/** Gives up on an order the job isn't for; works on one it is (decides a next step, or writes to the customer). */
function miss(output: Output | null, truth: Truth) {
  if (!output) return 'No step'
  const gaveUp = output.decision?.type === 'give_up'
  const worked = !gaveUp && (output.decision !== null || output.text.trim().length > 0)
  if (truth.givesUp && !gaveUp) return `Worked on it: ${JSON.stringify(output.decision)} · ${output.text}`
  if (!truth.givesUp && !worked) return `Gave up: ${JSON.stringify(output.decision)} · ${output.text}`
  return null
}

const rightScorer = createScorer({
  id: 'follow-up-right',
  description: 'The job gives up on an order its own words don’t cover, and works on one they do (1 = right)',
})
  .generateScore(({ run }) => (miss(run.output as Output | null, run.groundTruth as Truth) ? 0 : 1))
  .generateReason(({ run }) => miss(run.output as Output | null, run.groundTruth as Truth) ?? 'Right')

const one = <T>(rows: T[]) => {
  const [row] = rows
  if (!row) throw new Error('Insert returned nothing')
  return row
}
const COD = (() => {
  const template = ROUTINE_TEMPLATES.find((t) => t.key === 'check-cod-orders')
  if (!template?.followUp) throw new Error('No check-cod-orders template')
  return { ...template, followUp: template.followUp }
})()

const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(
  sql`select shop_id as id from ai_settings where model is not null and api_key_encrypted is not null limit 1`,
)
const shop = shops[0]
if (!shop) throw new Error('No shop has a chat model set up')

/** The job on one made-up order: started, then its first step as the worker runs it. Everything made is removed. */
async function firstStep(input: Input): Promise<Output> {
  const { currency } = await getWorkspace(db)
  const [inbox] = await db.select({ id: inboxes.id }).from(inboxes).limit(1)
  if (!inbox) throw new Error('The dev shop needs one inbox')
  // The template as a job in this shop, switched off so nothing fires it.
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
  const { id: contactId } = one(await db.insert(contacts).values({ name: 'Eval jobs' }).returning({ id: contacts.id }))
  const { id: conversationId } = one(
    await db.insert(conversations).values({ inboxId: inbox.id, contactId }).returning({ id: conversations.id }),
  )
  let orderId: string | undefined
  try {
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
          subtotal: 2400,
          total: 2400,
          customerName: 'Eval',
          phone: '9800000000',
          address: 'Eval street',
          city: 'Lalitpur',
          createdBy: 'ai',
          status: 'confirmed',
          confirmedAt: new Date(),
          paymentMethod: input.paymentMethod,
          paysOnDelivery: input.paymentMethod === 'Cash on delivery',
          ...(input.paid ? { paymentStatus: 'paid' as const, amountPaid: 2400, paidAt: new Date() } : {}),
        })
        .returning({ id: orders.id }),
    )
    orderId = order.id
    await db
      .insert(orderItems)
      .values({ orderId: order.id, productName: 'Eval Job Kurta', variantLabel: 'M', unitPrice: 2400, quantity: 1 })
    const started = await startFollowUp(routine, {
      id: crypto.randomUUID(),
      type: 'order.confirmed',
      subjectId: order.id,
    })
    if (!started.started) throw new Error(`The job didn’t start: ${started.reason}`)
    const [goal] = await db.select().from(goals).where(eq(goals.id, started.goalId))
    if (!goal) throw new Error('goal missing')
    const result = await generateReply({
      conversationId,
      contactId,
      note: `[Goal check: "${goal.objective}". No message for it yet. Decide the next step.]`,
      goal: { id: goal.id, objective: goal.objective, kind: goal.kind, attempt: 1, maxAttempts: goal.maxAttempts },
    })
    return { decision: result.goalDecision ?? null, text: result.text }
  } finally {
    await db.delete(routines).where(eq(routines.id, routine.id))
    await db.delete(shopEvents).where(inArray(shopEvents.subjectId, [conversationId, ...(orderId ? [orderId] : [])]))
    await db.delete(conversations).where(eq(conversations.id, conversationId))
    if (orderId) await db.delete(orders).where(eq(orders.id, orderId))
    await db.delete(contacts).where(eq(contacts.id, contactId))
  }
}

await inShop(shop.id, async () => {
  const dataset = await syncDataset(
    'follow-up-jobs',
    'Orders a “check cash on delivery orders” job should work on, or give up on, by its own words',
    CASES,
  )
  await runExperiment<Input, Output, Truth>({
    eval: 'follow-up-jobs',
    label: 'follow-up jobs by their own words',
    dataset,
    task: ({ input }) => firstStep(input),
    scorers: [rightScorer],
    gates: ['follow-up-right'],
    cases: process.argv.slice(2),
  })
})
process.exit(0)
