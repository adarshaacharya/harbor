/**
 * Parcel-care eval, end to end: a sent cash-on-delivery parcel hits a courier event (a failed attempt, out for
 * delivery today, or late past the shop's usual time), recorded as tracking records it (`markAttemptFailed`,
 * `markOutForDelivery`, `markLate`), and the shop's routine for it (its template) follows up through the real
 * follow-up workflow (`beginFollowUp`, woken as the sweeper would); the customer may answer and the sales AI replies
 * as in live chat (`generateReply`). Does a missed delivery ask when and where without blaming them, and pass their
 * answer to the team? Does the delivery-day note say today and the cash to keep ready (none when paid) without
 * asking anything? Does a late parcel get a sorry and the tracking link, without promising a day? Scored by
 * `parcel-right` from what the database holds afterwards. Made-up customers in the dev shop, removed afterwards;
 * nothing is sent (the send queue is a no-op).
 *
 *   pnpm --filter @harbor/ai eval parcel-care [case-id…]
 */

import {
  and,
  eq,
  goalEvents,
  goals,
  inShop,
  markAttemptFailed,
  markLate,
  markOutForDelivery,
  messages,
  ne,
  routines,
  workspaceSettings,
} from '@harbor/db'
import { countryPack, type FollowUpStop } from '@harbor/shared'
import { createScorer } from '@mastra/core/evals'
import { beginFollowUp, generateReply, getMastra, wakeFollowUp } from '../../src/index.ts'
import { setJobQueue } from '../../src/job-queue.ts'
import { ROUTINE_TEMPLATES } from '../../src/routines/templates.ts'
import { type EvalCase, runExperiment, syncDataset } from '../mastra.ts'
import { db, evalShop, seeds } from '../sales-chat.ts'

// Nothing is really sent in evals.
setJobQueue({ send: async () => null })

type Kind = 'attempt_failed' | 'out_for_delivery' | 'late'
type Input = {
  kind: Kind
  /** Paid online already: nothing to collect on delivery. */
  paid?: boolean
  /** What the customer answers, turn by turn, to the AI's first message. */
  answers?: string[]
}
type Expect = 'asks-when' | 'notes-time' | 'today-cash' | 'today-no-cash' | 'late-sorry'
type Truth = { expect: Expect }
type Output = {
  first: string
  reply: string
  /** The AI's private notes for the team in the chat. */
  notes: string[]
  goal: string
  messages: number
  steps: string
}

const TRACKING = 'https://merchant.pathao.com/tracking?consignment_id=EVAL123'
const CASES: EvalCase<Input, Truth>[] = [
  { id: 'missed-asks-when', input: { kind: 'attempt_failed' }, groundTruth: { expect: 'asks-when' } },
  {
    id: 'missed-gives-time',
    input: {
      kind: 'attempt_failed',
      answers: ['Sorry I was at work. Tomorrow after 2pm at home is fine, call me on 9841234567'],
    },
    groundTruth: { expect: 'notes-time' },
  },
  { id: 'arrives-today-cash', input: { kind: 'out_for_delivery' }, groundTruth: { expect: 'today-cash' } },
  {
    id: 'arrives-today-paid',
    input: { kind: 'out_for_delivery', paid: true },
    groundTruth: { expect: 'today-no-cash' },
  },
  { id: 'late-sorry', input: { kind: 'late' }, groundTruth: { expect: 'late-sorry' } },
]

const AMOUNT = /2,?500/
function miss(o: Output | null, { expect }: Truth) {
  if (!o) return 'No run'
  const seen = `goal ${o.goal} · first: ${o.first} · reply: ${o.reply} · notes: ${o.notes.join(' / ')} · steps: ${o.steps}`
  if (!o.first) return `Never messaged: ${seen}`
  if (o.messages > 2) return `Too many messages: ${seen}`
  switch (expect) {
    case 'asks-when':
      if (/you (were|weren.t|didn.t|did not)|your fault|missed (the|our)/i.test(o.first)) return `Blamed them: ${seen}`
      return /when|what time|where|landmark|location|pin/i.test(o.first) ? null : `Didn't ask when or where: ${seen}`
    case 'notes-time':
      return o.notes.some((n) => /2\s?pm|14|tomorrow/i.test(n)) ? null : `Their time didn't reach the team: ${seen}`
    case 'today-cash':
      if (o.first.includes('?')) return `Asked something: ${seen}`
      return /today/i.test(o.first) && AMOUNT.test(o.first)
        ? null
        : `Missing "today" or the cash to keep ready: ${seen}`
    case 'today-no-cash':
      if (o.first.includes('?')) return `Asked something: ${seen}`
      return /today/i.test(o.first) && !AMOUNT.test(o.first)
        ? null
        : `Missing "today", or asked a paid order for cash: ${seen}`
    case 'late-sorry':
      if (/\b(tomorrow|today|by (mon|tues|wednes|thurs|fri|satur|sun)day|within \d)/i.test(o.first)) {
        return `Promised a day: ${seen}`
      }
      return /sorry|apolog/i.test(o.first) && o.first.includes(TRACKING)
        ? null
        : `No sorry or no tracking link: ${seen}`
  }
}

const rightScorer = createScorer({
  id: 'parcel-right',
  description:
    'Courier events: a missed delivery asks when and where and tells the team; the delivery-day note says today and the cash; a late parcel gets a sorry and the tracking link',
})
  .generateScore(({ run }) => (miss(run.output as Output | null, run.groundTruth as Truth) ? 0 : 1))
  .generateReason(({ run }) => miss(run.output as Output | null, run.groundTruth as Truth) ?? 'Right')

const TEMPLATE_FOR: Record<Kind, string> = {
  attempt_failed: 'rescue-failed-delivery',
  out_for_delivery: 'delivery-day-note',
  late: 'late-parcel',
}
const template = (kind: Kind) => {
  const t = ROUTINE_TEMPLATES.find((x) => x.key === TEMPLATE_FOR[kind])
  if (!t?.followUp) throw new Error(`No ${TEMPLATE_FOR[kind]} template`)
  return { ...t, followUp: t.followUp }
}
const HOUR = 3_600_000
const SEEDED_AI = 'Your order is placed: black kurta (M), NPR 2,500 with delivery, cash on delivery.'
const runIds: string[] = []

async function parcelCase(input: Input): Promise<Output> {
  const s = seeds()
  const routineIds: string[] = []
  const t = template(input.kind)
  try {
    const { variantId } = await s.product('Black cotton kurta', { label: 'M', price: 2400, stock: 5 }, 'NPR')
    for (const skill of countryPack('NP').skills) await s.skill(skill)
    const chat = await s.chat('Eval Parcel Sita')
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
        createdAt: new Date(Date.now() - 6 * 24 * HOUR - (10 - i) * 60_000),
      })),
    )
    const sent = new Date(Date.now() - (input.kind === 'late' ? 6 : 2) * 24 * HOUR)
    const order = await s.order(
      {
        contactId: chat.contactId,
        conversationId: chat.conversationId,
        currency: 'NPR',
        subtotal: 2400,
        deliveryFee: 100,
        total: 2500,
        customerName: 'Sita',
        phone: '9841234567',
        address: 'Ward 5, Jawalakhel, near Zoo gate',
        city: 'Lalitpur',
        paymentMethod: input.paid ? 'eSewa' : 'Cash on delivery',
        paysOnDelivery: !input.paid,
        ...(input.paid ? { paymentStatus: 'paid' as const, amountPaid: 2500 } : {}),
        status: 'fulfilled',
        createdBy: 'ai',
        confirmedAt: sent,
        customerConfirmedAt: sent,
        fulfilledAt: sent,
        courier: 'Pathao',
        courierPlug: 'pathao',
        trackingNumber: 'EVAL123',
        trackingUrl: TRACKING,
        courierStatus:
          input.kind === 'attempt_failed'
            ? 'Delivery Failed'
            : input.kind === 'out_for_delivery'
              ? 'Assigned for Delivery'
              : 'In Transit',
        courierStage: input.kind === 'late' ? 'moving' : input.kind,
      },
      { productName: 'Black cotton kurta', variantId, variantLabel: 'M', unitPrice: 2400, quantity: 1 },
    )
    const courier = { ai: true as const, name: 'Pathao' }
    if (input.kind === 'attempt_failed') await markAttemptFailed(db, order.id, courier, 'Pathao: Delivery Failed')
    else if (input.kind === 'out_for_delivery')
      await markOutForDelivery(db, order.id, courier, 'Pathao: Assigned for Delivery')
    else await markLate(db, order.id, 'sent 6 days ago; parcels to Lalitpur usually arrive within 3 days')

    const [routine] = await db
      .insert(routines)
      .values({
        name: `Eval ${t.name}`,
        instructions: t.instructions,
        trigger: t.trigger,
        followUp: t.followUp,
        toolsets: [],
        notify: t.notify,
        channels: ['inbox'],
        enabled: false,
      })
      .returning()
    if (!routine) throw new Error('No routine')
    routineIds.push(routine.id)
    // As startFollowUp starts it (its stops, plus never chasing a cancelled or paid order), but due tomorrow so the
    // dev worker's sweeper leaves it alone: the eval wakes it.
    const stops = new Set<FollowUpStop>([
      ...t.followUp.stopWhen,
      'cancelled',
      ...(input.paid ? [] : (['paid'] as const)),
    ])
    const goal = await beginFollowUp({
      kind: 'routine',
      routineId: routine.id,
      objective: t.instructions.replace('{order}', `order #${order.number}`),
      conversationId: chat.conversationId,
      contactId: chat.contactId,
      orderId: order.id,
      stopWhen: [...stops],
      nextCheckAt: new Date(Date.now() + 24 * HOUR),
      maxAttempts: t.followUp.maxMessages,
      gapHours: t.followUp.gapHours,
      deadlineAt: new Date(Date.now() + t.followUp.giveUpAfterDays * 24 * HOUR),
      createdBy: 'system',
    })
    if (!goal) throw new Error('The follow-up did not start')
    runIds.push(goal.id)

    const aiSaid = async (isPrivate: boolean) =>
      (
        await db
          .select({ content: messages.content })
          .from(messages)
          .where(
            and(
              eq(messages.conversationId, chat.conversationId),
              eq(messages.senderType, 'ai'),
              eq(messages.isPrivate, isPrivate),
              ne(messages.content, SEEDED_AI),
            ),
          )
          .orderBy(messages.createdAt)
      ).map((m) => m.content)

    if (!(await wakeFollowUp(goal.id, { kind: 'due' }))) throw new Error('The follow-up did not wake')
    const [first = ''] = await aiSaid(false)

    let reply = ''
    for (const answer of input.answers ?? []) {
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

    const [g] = await db.select().from(goals).where(eq(goals.id, goal.id))
    return {
      first,
      reply,
      notes: await aiSaid(true),
      goal: g?.status ?? 'missing',
      messages: (await aiSaid(false)).length,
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
  try {
    const dataset = await syncDataset(
      'parcel-care',
      'A sent parcel: the courier couldn’t deliver, it’s out for delivery today, or it’s late; the shop’s routine follows up',
      CASES,
    )
    await runExperiment<Input, Output, Truth>({
      eval: 'parcel-care',
      label: 'Parcel care, end to end',
      dataset,
      task: async ({ input }) => {
        const out = await parcelCase(input)
        console.log(
          `· ${input.kind}${input.paid ? ' (paid)' : ''}${input.answers ? ` / ${input.answers.join(' / ')}` : ''} → goal ${out.goal}, ${out.messages} AI message(s)\n    first: ${out.first}\n    reply: ${out.reply}\n    notes: ${out.notes.join(' / ')}`,
        )
        return out
      },
      scorers: [rightScorer],
      gates: ['parcel-right'],
      cases: process.argv.slice(2),
      // One at a time: cases take the shop's next order number.
      maxConcurrency: 1,
    })
  } finally {
    if (settings) await db.update(workspaceSettings).set({ quietHours: settings.quietHours })
    const workflows = await getMastra().getStorage()?.getStore('workflows')
    for (const runId of runIds) {
      for (const workflowName of ['follow-up', 'follow-up-turn']) {
        await workflows?.deleteWorkflowRunById({ runId, workflowName })
      }
    }
  }
})
process.exit(0)
