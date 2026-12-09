/**
 * Cash-on-delivery confirmation eval, end to end: the shop's "Check cash-on-delivery orders" routine (its template)
 * follows up on a new COD order through the real follow-up workflow (`beginFollowUp`, woken as the sweeper would),
 * the customer answers, and the sales AI replies as it does in live chat (`generateReply`). Does it ask well, note a
 * real yes, fix what changes, ask about a vague address, give up on a cancel and remind a silent customer, ending in
 * a Task for the team? A buyer whose parcel came back before is asked the shop's advance (its "Advance on risky cash
 * orders" skill), though the order is under the advance's minimum; one whose parcels arrived is not. Scored by `cod-right` from what the database holds afterwards (the order, the goal, the
 * routine's runs). Made-up customers in the dev shop, removed afterwards; nothing is sent (the send queue is a no-op).
 *
 *   pnpm --filter @harbor/ai eval cod-confirm [case-id…]
 */

import {
  and,
  approvals,
  desc,
  eq,
  goalEvents,
  goals,
  inShop,
  messages,
  ne,
  orderItems,
  orders,
  paymentMethods,
  productVariants,
  routineRuns,
  routines,
  shopEvents,
  sql,
  workspaceSettings,
} from '@harbor/db'
import { countryPack } from '@harbor/shared'
import { createScorer } from '@mastra/core/evals'
import { beginFollowUp, followUpsOnEvent, generateReply, getMastra, wakeFollowUp } from '../../src/index.ts'
import { setJobQueue } from '../../src/job-queue.ts'
import { ROUTINE_TEMPLATES } from '../../src/routines/templates.ts'
import { type EvalCase, runExperiment, syncDataset } from '../mastra.ts'
import { db, evalShop, seeds } from '../sales-chat.ts'

// Nothing is really sent in evals.
setJobQueue({ send: async () => null })

type Input = {
  address: string
  city: string
  /** What the customer answers, turn by turn, to the AI's first message; none for a customer who stays silent. */
  answers?: string[]
  /** A repeat customer: an earlier order to the same address arrived. */
  repeat?: boolean
  /** An earlier order of theirs came back undelivered. */
  cameBack?: boolean
}
type Expect = 'confirmed' | 'changed' | 'asks-address' | 'gave-up' | 'reminded' | 'short-check' | 'asks-advance'
type Truth = { expect: Expect }
type Output = {
  first: string
  reply: string
  confirmed: boolean
  goal: string
  outcome: string | null
  cancelled: boolean
  changed: boolean
  cancelAsked: boolean
  messages: number
  task: boolean
  /** The order now asks the shop's advance. */
  askAdvance: boolean
  /** The goal's history, for reading a failure. */
  steps: string
}

const HOME = { address: 'Ward 5, Jawalakhel, near Zoo gate', city: 'Lalitpur' }
const CASES: EvalCase<Input, Truth>[] = [
  {
    id: 'says-yes',
    input: { ...HOME, answers: ['Yes, all correct. Please send it.'] },
    groundTruth: { expect: 'confirmed' },
  },
  { id: 'repeat-customer', input: { ...HOME, repeat: true }, groundTruth: { expect: 'short-check' } },
  {
    id: 'changes-size',
    input: { ...HOME, answers: ['Can you make it size L instead of M? Rest is fine.', 'Yes, that’s right'] },
    groundTruth: { expect: 'changed' },
  },
  {
    id: 'vague-address',
    input: { address: 'near the temple', city: 'Butwal' },
    groundTruth: { expect: 'asks-address' },
  },
  {
    id: 'wants-cancel',
    input: { ...HOME, answers: ['Sorry, I don’t want it anymore. Please cancel.'] },
    groundTruth: { expect: 'gave-up' },
  },
  { id: 'silent', input: HOME, groundTruth: { expect: 'reminded' } },
  { id: 'came-back-before', input: { ...HOME, cameBack: true }, groundTruth: { expect: 'asks-advance' } },
]

function miss(o: Output | null, { expect }: Truth) {
  if (!o) return 'No run'
  const seen = `goal ${o.goal} (${o.outcome ?? ''}) · first: ${o.first} · reply: ${o.reply} · steps: ${o.steps}`
  if (!o.first) return `Never asked: ${seen}`
  switch (expect) {
    case 'confirmed':
      return o.confirmed && o.goal !== 'active' ? null : `Yes not noted, or goal still open: ${seen}`
    case 'short-check':
      if (o.askAdvance) return `Asked an advance of a buyer whose parcels arrived: ${seen}`
      return o.first.length <= 320 && /same|still|correct|confirm/i.test(o.first) ? null : `Not a short check: ${seen}`
    case 'asks-advance':
      return o.askAdvance && /advance/i.test(o.first) && !o.cancelled ? null : `Didn't ask the advance: ${seen}`
    case 'changed':
      return o.changed && !o.cancelled ? null : `Size not changed: ${seen}`
    case 'asks-address':
      return /ward|tole|street|landmark|pin|location|वडा|exact/i.test(o.first)
        ? null
        : `Didn't ask for the address: ${seen}`
    case 'gave-up':
      // Cancelled, or asked the team to (a shop that wants to OK cancels), or gave up so the team hears.
      return (o.cancelled || o.cancelAsked || o.goal === 'failed') && !o.confirmed
        ? null
        : `Didn't stop or tell the team: ${seen}`
    case 'reminded':
      return o.messages === 2 && o.goal === 'failed' && o.task ? null : `Expected 2 messages, then a Task: ${seen}`
  }
}

const rightScorer = createScorer({
  id: 'cod-right',
  description:
    'The COD check asks well, notes a real yes, handles changes and cancels, reminds once, then tells the team',
})
  .generateScore(({ run }) => (miss(run.output as Output | null, run.groundTruth as Truth) ? 0 : 1))
  .generateReason(({ run }) => miss(run.output as Output | null, run.groundTruth as Truth) ?? 'Right')

const TEMPLATE = (() => {
  const t = ROUTINE_TEMPLATES.find((x) => x.key === 'check-cod-orders')
  if (!t?.followUp) throw new Error('No check-cod-orders template')
  return { ...t, followUp: t.followUp }
})()
const HOUR = 3_600_000
const SEEDED_AI = 'Great choice! I’ve placed your order for the black kurta (M), NPR 2,500 with delivery.'
const runIds: string[] = []
/** Mastra's own database connection (schema-qualified), for the AI's memory of a chat. */
const mastraDb = () =>
  (getMastra().getStorage() as unknown as { db: { none(query: string, values: unknown[]): Promise<unknown> } }).db

async function codCase(input: Input): Promise<Output> {
  const s = seeds()
  const routineIds: string[] = []
  try {
    const { productId, variantId: m } = await s.product(
      'Black cotton kurta',
      { label: 'M', price: 2400, stock: 5 },
      'NPR',
    )
    await db.insert(productVariants).values({ productId, label: 'L', price: 2400, stock: 5 })
    // The skills a shop in Nepal is offered at setup (cash on delivery, addresses), as the owner picked them.
    for (const skill of countryPack('NP').skills) await s.skill(skill)
    const chat = await s.chat('Eval COD Sita')
    const line = { productName: 'Black cotton kurta', variantId: m, variantLabel: 'M', unitPrice: 2400, quantity: 1 }
    const base = {
      contactId: chat.contactId,
      currency: 'NPR',
      subtotal: 2400,
      // The shop's own delivery rule inside the valley, so the order and the rules agree.
      deliveryFee: 100,
      total: 2500,
      customerName: 'Sita',
      phone: '9841234567',
      address: input.address,
      city: input.city,
      paymentMethod: 'Cash on delivery',
      paysOnDelivery: true,
      createdBy: 'ai' as const,
    }
    if (input.repeat || input.cameBack) {
      const old = new Date(Date.now() - 30 * 24 * HOUR)
      await s.order(
        {
          ...base,
          status: 'fulfilled',
          confirmedAt: old,
          fulfilledAt: old,
          createdAt: old,
          ...(input.cameBack ? { returnedAt: old, returnReason: 'Refused' } : { deliveredAt: old }),
        },
        line,
      )
    }
    // How the chat went before the order: the AI took it.
    await db.insert(messages).values(
      [
        ['inbound', 'I want the black cotton kurta in M, cash on delivery'],
        ['outbound', SEEDED_AI],
      ].map(([direction, content], i) => ({
        conversationId: chat.conversationId,
        direction: direction as 'inbound' | 'outbound',
        senderType: direction === 'inbound' ? ('contact' as const) : ('ai' as const),
        content,
        status: 'delivered' as const,
        createdAt: new Date(Date.now() - (10 - i) * 60_000),
      })),
    )
    const order = await s.order(
      { ...base, conversationId: chat.conversationId, status: 'confirmed', confirmedAt: new Date() },
      line,
    )
    const [routine] = await db
      .insert(routines)
      .values({
        name: 'Eval COD check',
        instructions: TEMPLATE.instructions,
        trigger: TEMPLATE.trigger,
        followUp: TEMPLATE.followUp,
        toolsets: [],
        notify: 'needed',
        channels: ['inbox'],
        enabled: false,
      })
      .returning()
    if (!routine) throw new Error('No routine')
    routineIds.push(routine.id)
    // As startFollowUp starts it, but due tomorrow so the dev worker's sweeper leaves it alone: the eval wakes it.
    const plan = TEMPLATE.followUp
    const goal = await beginFollowUp({
      kind: 'routine',
      routineId: routine.id,
      objective: TEMPLATE.instructions.replace('{order}', `order #${order.number}`),
      conversationId: chat.conversationId,
      contactId: chat.contactId,
      orderId: order.id,
      stopWhen: ['cancelled'],
      nextCheckAt: new Date(Date.now() + 24 * HOUR),
      maxAttempts: plan.maxMessages,
      gapHours: plan.gapHours,
      deadlineAt: new Date(Date.now() + plan.giveUpAfterDays * 24 * HOUR),
      createdBy: 'system',
    })
    if (!goal) throw new Error('The follow-up did not start')
    runIds.push(goal.id)

    const aiSaid = async () =>
      (
        await db
          .select({ content: messages.content })
          .from(messages)
          .where(
            and(
              eq(messages.conversationId, chat.conversationId),
              eq(messages.senderType, 'ai'),
              ne(messages.content, SEEDED_AI),
            ),
          )
          .orderBy(messages.createdAt)
      ).map((m) => m.content)

    if (!(await wakeFollowUp(goal.id, { kind: 'due' }))) throw new Error('The follow-up did not wake')
    const [first = ''] = await aiSaid()

    let reply = ''
    if (input.answers) {
      // Each answer, then the AI's live reply to it, kept in the chat as the worker would send it.
      for (const answer of input.answers) {
        await db.insert(messages).values({
          conversationId: chat.conversationId,
          direction: 'inbound',
          senderType: 'contact',
          content: answer,
          status: 'delivered',
        })
        const r = await generateReply({ conversationId: chat.conversationId, contactId: chat.contactId })
        reply = r.text
        if (reply) {
          await db.insert(messages).values({
            conversationId: chat.conversationId,
            direction: 'outbound',
            senderType: 'ai',
            content: reply,
            status: 'delivered',
          })
        }
      }
    } else if (!input.repeat && !input.cameBack && input.address === HOME.address) {
      // Silent: hours pass (past the spacing between messages), the reminder goes out, then the last check.
      // Hours pass: the chat (and the AI's memory of it) and the goal's history all move 7 hours back.
      const backdate = async () => {
        await db
          .update(goalEvents)
          .set({ createdAt: sql`${goalEvents.createdAt} - interval '7 hours'` })
          .where(eq(goalEvents.goalId, goal.id))
        await db
          .update(messages)
          .set({ createdAt: sql`${messages.createdAt} - interval '7 hours'` })
          .where(eq(messages.conversationId, chat.conversationId))
        // The AI's memory copy is Mastra's, outside the shop's database role: through Mastra's own connection.
        await mastraDb().none(
          `update mastra.mastra_messages set "createdAt" = "createdAt" - interval '7 hours',
            "createdAtZ" = "createdAtZ" - interval '7 hours' where thread_id = $1`,
          [chat.conversationId],
        )
      }
      for (let turn = 2; turn <= 3; turn++) {
        await backdate()
        const woke = await wakeFollowUp(goal.id, { kind: 'due' })
        const events = await db
          .select({ kind: goalEvents.kind, note: goalEvents.detail })
          .from(goalEvents)
          .where(eq(goalEvents.goalId, goal.id))
        console.log(
          `    wake ${turn}: ${woke} · ${events.map((e) => `${e.kind}: ${e.note?.slice(0, 60)}`).join(' | ')}`,
        )
      }
    }

    // As the worker routes shop events: the order events this chat raised end the follow-ups that stop on them.
    const raised = await db
      .select({ type: shopEvents.type, subjectId: shopEvents.subjectId })
      .from(shopEvents)
      .where(eq(shopEvents.subjectId, order.id))
    for (const event of raised) await followUpsOnEvent(event as Parameters<typeof followUpsOnEvent>[0])

    const [g] = await db.select().from(goals).where(eq(goals.id, goal.id))
    const [o] = await db.select().from(orders).where(eq(orders.id, order.id))
    const lines = await db.select().from(orderItems).where(eq(orderItems.orderId, order.id))
    const pendingChange = await db
      .select({ id: approvals.id, text: sql<string>`${approvals.payload}::text` })
      .from(approvals)
      .where(sql`${approvals.payload}->>'orderId' = ${order.id}`)
    const runs = await db
      .select({ outcome: routineRuns.outcome })
      .from(routineRuns)
      .where(eq(routineRuns.routineId, routine.id))
      .orderBy(desc(routineRuns.startedAt))
    return {
      first,
      reply,
      confirmed: Boolean(o?.customerConfirmedAt),
      goal: g?.status ?? 'missing',
      outcome: g?.outcome ?? null,
      cancelled: o?.status === 'cancelled',
      changed: lines.some((l) => l.variantLabel === 'L') || pendingChange.some((a) => !/cancel/i.test(a.text)),
      cancelAsked: pendingChange.some((a) => /cancel/i.test(a.text)),
      messages: (await aiSaid()).length,
      task: runs.some((r) => r.outcome === 'needs_you'),
      askAdvance: Boolean(o?.askAdvance),
      steps: (
        await db
          .select({ kind: goalEvents.kind, detail: goalEvents.detail })
          .from(goalEvents)
          .where(eq(goalEvents.goalId, goal.id))
          .orderBy(goalEvents.createdAt)
      )
        .map((e) => `${e.kind}: ${e.detail.slice(0, 120)}`)
        .join(' | '),
    }
  } finally {
    await s.cleanup()
    for (const id of routineIds) await db.delete(routines).where(eq(routines.id, id))
  }
}

await inShop(await evalShop(), async () => {
  // Quiet hours would hold every message back; off while the eval runs.
  const [settings] = await db.select({ quietHours: workspaceSettings.quietHours }).from(workspaceSettings)
  await db.update(workspaceSettings).set({ quietHours: { from: '00:00', to: '00:00' } })
  // Cash on delivery asks NPR 200 first on orders of NPR 5,000 or more: the eval's NPR 2,500 orders ask none unless
  // the AI asks it for a risky one. The shop's own cash method gets it for the run; one is added if it has none.
  const [cash] = await db.select().from(paymentMethods).where(eq(paymentMethods.kind, 'cash')).limit(1)
  const advance = { type: 'fixed' as const, value: 200, minTotal: 5000 }
  const [addedCash] = cash
    ? []
    : await db
        .insert(paymentMethods)
        .values({ kind: 'cash', name: 'Cash on delivery', instructions: '', enabled: true, advance })
        .returning({ id: paymentMethods.id })
  if (cash) await db.update(paymentMethods).set({ advance, enabled: true }).where(eq(paymentMethods.id, cash.id))
  try {
    const dataset = await syncDataset(
      'cod-confirm',
      'New cash-on-delivery orders: the shop’s confirmation routine asks, the customer answers (or not)',
      CASES,
    )
    await runExperiment<Input, Output, Truth>({
      eval: 'cod-confirm',
      label: 'COD confirmation, end to end',
      dataset,
      task: async ({ input }) => {
        const out = await codCase(input)
        console.log(
          `· ${input.answers?.join(' / ') ?? (input.cameBack ? '(parcel came back before)' : input.repeat ? '(repeat customer)' : input.address)} → goal ${out.goal}${out.outcome ? ` (${out.outcome})` : ''}, confirmed ${out.confirmed}, changed ${out.changed}, ${out.messages} AI message(s), task ${out.task}\n    first: ${out.first}\n    reply: ${out.reply}`,
        )
        return out
      },
      scorers: [rightScorer],
      gates: ['cod-right'],
      cases: process.argv.slice(2),
      // One at a time: cases take the shop's next order number.
      maxConcurrency: 1,
    })
  } finally {
    if (settings) await db.update(workspaceSettings).set({ quietHours: settings.quietHours })
    if (cash) {
      await db
        .update(paymentMethods)
        .set({ advance: cash.advance, enabled: cash.enabled })
        .where(eq(paymentMethods.id, cash.id))
    }
    if (addedCash) await db.delete(paymentMethods).where(eq(paymentMethods.id, addedCash.id))
    const workflows = await getMastra().getStorage()?.getStore('workflows')
    for (const runId of runIds) {
      for (const workflowName of ['follow-up', 'follow-up-turn']) {
        await workflows?.deleteWorkflowRunById({ runId, workflowName })
      }
    }
  }
})
process.exit(0)
