/**
 * The follow-up workflow on the dev database, with the AI's reply faked (no model call): a follow-up starts waiting,
 * a wake lets the AI message once, spacing holds the next wake back, a restart never sends twice, Stop ends it, and a
 * reply or an order change ends the follow-ups that stop on it at once. A nudge the AI plans is a one-message follow-up.
 * Made-up customers in the dev shop, removed after; nothing is sent.
 */

import { RequestContext } from '@mastra/core/request-context'
import {
  and,
  contacts,
  conversations,
  eq,
  getDb,
  getWorkspace,
  goalEvents,
  goals,
  inboxes,
  messages,
  orders,
  sql,
} from '@omni/db'
import type { FollowUpStop } from '@omni/shared'
import { afterAll, expect, it, vi } from 'vitest'
import { quietUntil } from '../src/follow-ups/gates.ts'
import { scheduleFollowUpTool } from '../src/tools.ts'
import { inDevShop } from './shop.ts'

const reply = vi.hoisted(() => ({ text: 'Hi! Just checking you got the payment link.', calls: 0 }))

vi.mock('../src/reply.ts', () => ({
  generateReply: async () => {
    reply.calls++
    return { text: reply.text, photos: [], cards: {}, traceId: null, goalDecision: undefined }
  },
}))
// Quiet hours depend on the time the test runs; here there are none.
vi.mock('@omni/db', async (actual) => {
  const db = await actual<typeof import('@omni/db')>()
  return {
    ...db,
    getWorkspace: async (...args: Parameters<typeof db.getWorkspace>) => ({
      ...(await db.getWorkspace(...args)),
      quietHours: { from: '00:00', to: '00:00' },
    }),
  }
})

const { beginFollowUp, endFollowUp, followUpsOnEvent, followUpsOnReply, getMastra, wakeFollowUp } = await import(
  '../src/index.ts'
)

const made: { contactId: string; conversationId: string }[] = []
const runIds: string[] = []

afterAll(() =>
  inDevShop(async () => {
    const db = getDb()
    for (const chat of made) {
      await db.delete(conversations).where(eq(conversations.id, chat.conversationId))
      await db.delete(contacts).where(eq(contacts.id, chat.contactId))
    }
    const workflows = await getMastra().getStorage()?.getStore('workflows')
    for (const runId of runIds) {
      for (const workflowName of ['follow-up', 'follow-up-turn']) {
        await workflows?.deleteWorkflowRunById({ runId, workflowName })
      }
    }
  }),
)

/** A made-up customer's chat, in an inbox with AI on. */
async function newChat() {
  const db = getDb()
  const [inbox] = await db.select({ id: inboxes.id }).from(inboxes).where(eq(inboxes.aiEnabled, true)).limit(1)
  if (!inbox) throw new Error('The dev shop needs an inbox with AI on')
  const [contact] = await db.insert(contacts).values({ name: 'Test follow-up' }).returning({ id: contacts.id })
  if (!contact) throw new Error('No contact')
  const [conversation] = await db
    .insert(conversations)
    .values({ inboxId: inbox.id, contactId: contact.id })
    .returning({ id: conversations.id })
  if (!conversation) throw new Error('No chat')
  const chat = { contactId: contact.id, conversationId: conversation.id }
  made.push(chat)
  return chat
}

const run = (goalId: string) => getMastra().getWorkflow('followUp').getWorkflowRunById(goalId)
const goalRow = async (goalId: string) => (await getDb().select().from(goals).where(eq(goals.id, goalId)))[0]

async function begin(
  extra: { stopWhen?: FollowUpStop[]; orderId?: string; chat?: Awaited<ReturnType<typeof newChat>> } = {},
) {
  const chat = extra.chat ?? (await newChat())
  const goal = await beginFollowUp({
    stopWhen: extra.stopWhen,
    orderId: extra.orderId,
    kind: 'custom',
    objective: 'Get the payment for the order',
    conversationId: chat.conversationId,
    contactId: chat.contactId,
    nextCheckAt: new Date(),
    maxAttempts: 2,
    gapHours: 20,
    deadlineAt: new Date(Date.now() + 86_400_000),
    createdBy: 'user',
  })
  if (!goal) throw new Error('Not started')
  runIds.push(goal.id)
  return goal
}

it('waits as soon as it starts, then messages once when woken, and spacing holds the next wake back', () =>
  inDevShop(async () => {
    const goal = await begin()
    expect((await run(goal.id))?.status).toBe('suspended')

    reply.calls = 0
    expect(await wakeFollowUp(goal.id, { kind: 'due' })).toBe(true)
    expect(reply.calls).toBe(1)
    let row = await goalRow(goal.id)
    expect(row?.attempts).toBe(1)
    expect(row?.status).toBe('active')
    // Next look after the gap (20 hours), and the run waits for it.
    expect(row?.nextCheckAt?.getTime()).toBeGreaterThan(Date.now() + 19 * 3_600_000)
    expect((await run(goal.id))?.status).toBe('suspended')
    const sent = await getDb()
      .select({ content: messages.content })
      .from(messages)
      .where(eq(messages.conversationId, goal.conversationId ?? ''))
    expect(sent.map((m) => m.content)).toContain(reply.text)

    // Woken again at once: one message every few hours per customer, so it only waits.
    expect(await wakeFollowUp(goal.id, { kind: 'due' })).toBe(true)
    expect(reply.calls).toBe(1)
    row = await goalRow(goal.id)
    expect(row?.attempts).toBe(1)
    expect(row?.nextCheckAt?.getTime()).toBeLessThan(Date.now() + 7 * 3_600_000)

    // A teammate stops it: the run finishes and the goal ends.
    expect(await endFollowUp(goal.id, { status: 'cancelled', outcome: 'Stopped by Test' })).toBe(true)
    expect((await goalRow(goal.id))?.status).toBe('cancelled')
    expect((await run(goal.id))?.status).toBe('success')
    expect(await endFollowUp(goal.id, { status: 'cancelled', outcome: 'Again' })).toBe(false)
  }))

it('never sends twice when a restart runs the message step again', () =>
  inDevShop(async () => {
    const goal = await begin()
    // As if this turn's message step already held a draft for a teammate, then the process stopped before saving
    // what came next: the step runs again and must not write another one.
    await getDb()
      .insert(goalEvents)
      .values({ goalId: goal.id, kind: 'waiting', detail: 'Draft held', createdAt: new Date(Date.now() + 60_000) })
    reply.calls = 0
    expect(await wakeFollowUp(goal.id, { kind: 'due' })).toBe(true)
    expect(reply.calls).toBe(0)
    expect((await goalRow(goal.id))?.attempts).toBe(1)
    await endFollowUp(goal.id, { status: 'cancelled', outcome: 'Test over' })
  }))

it('ends at once when the customer writes back, if it stops on a reply', () =>
  inDevShop(async () => {
    const chat = await newChat()
    const stops = await begin({ chat, stopWhen: ['replied'] })
    const keeps = await begin({ chat })
    expect(await followUpsOnReply(chat.conversationId)).toBe(1)
    const ended = await goalRow(stops.id)
    expect([ended?.status, ended?.outcome]).toEqual(['done', 'The customer wrote back'])
    expect((await run(stops.id))?.status).toBe('success')
    expect((await goalRow(keeps.id))?.status).toBe('active')
    await endFollowUp(keeps.id, { status: 'cancelled', outcome: 'Test over' })
  }))

it('ends at once when its order is paid, and not on a change it doesn’t stop on', () =>
  inDevShop(async () => {
    const db = getDb()
    const chat = await newChat()
    const [{ next = 1 } = {}] = await db
      .select({ next: sql<number>`coalesce(max(${orders.number}), 1000) + 1` })
      .from(orders)
    const [order] = await db
      .insert(orders)
      .values({
        number: next,
        contactId: chat.contactId,
        conversationId: chat.conversationId,
        currency: (await getWorkspace(db)).currency,
        subtotal: 2400,
        total: 2400,
        customerName: 'Test',
        phone: '9800000000',
        address: 'Test street',
        city: 'Lalitpur',
        createdBy: 'ai',
      })
      .returning({ id: orders.id })
    if (!order) throw new Error('No order')
    try {
      const goal = await begin({ chat, orderId: order.id, stopWhen: ['paid', 'cancelled'] })
      expect(await followUpsOnEvent({ type: 'order.fulfilled', subjectId: order.id })).toBe(0)
      expect((await goalRow(goal.id))?.status).toBe('active')
      expect(await followUpsOnEvent({ type: 'order.paid', subjectId: order.id })).toBe(1)
      const ended = await goalRow(goal.id)
      expect([ended?.status, ended?.outcome]).toEqual(['done', 'Paid'])
      expect((await run(goal.id))?.status).toBe('success')
    } finally {
      await db.delete(orders).where(eq(orders.id, order.id))
    }
  }))

/** The sales AI calling schedule-follow-up in this chat. */
async function planNudge(conversationId: string, reason: string) {
  const requestContext = new RequestContext()
  requestContext.set('conversationId', conversationId)
  const result = await scheduleFollowUpTool.execute?.({ inHours: 4, reason }, { requestContext } as never)
  const [goal] = await getDb()
    .select()
    .from(goals)
    .where(and(eq(goals.conversationId, conversationId), eq(goals.kind, 'nudge'), eq(goals.status, 'active')))
  if (goal) runIds.push(goal.id)
  return { result, goal }
}

it('plans a nudge as a one-message follow-up: a new plan replaces it, and it ends once sent', () =>
  inDevShop(async () => {
    const chat = await newChat()
    const first = await planNudge(chat.conversationId, 'payment for the order')
    expect(first.result).toMatchObject({ ok: true })
    expect(first.goal?.stopWhen).toEqual(['replied'])
    expect((await run(first.goal?.id ?? ''))?.status).toBe('suspended')

    const second = await planNudge(chat.conversationId, 'whether the size fits')
    const replaced = await goalRow(first.goal?.id ?? '')
    expect([replaced?.status, replaced?.outcome]).toEqual(['cancelled', 'Replaced by a newer follow-up'])
    if (!second.goal) throw new Error('No nudge')

    reply.calls = 0
    expect(await wakeFollowUp(second.goal.id, { kind: 'due' })).toBe(true)
    expect(reply.calls).toBe(1)
    const sent = await goalRow(second.goal.id)
    expect([sent?.status, sent?.outcome, sent?.attempts]).toEqual(['done', 'Sent the message', 1])
  }))

it('calls a planned nudge off when the customer writes first', () =>
  inDevShop(async () => {
    const chat = await newChat()
    const { goal } = await planNudge(chat.conversationId, 'payment for the order')
    expect(await followUpsOnReply(chat.conversationId)).toBe(1)
    expect((await goalRow(goal?.id ?? ''))?.status).toBe('done')
    expect((await run(goal?.id ?? ''))?.status).toBe('success')
  }))

it('knows when quiet hours end, across midnight', () => {
  const at = new Date('2026-11-12T17:00:00Z') // 22:45 in Kathmandu
  const until = quietUntil('Asia/Kathmandu', { from: '21:00', to: '08:00' }, at)
  expect(until?.toISOString()).toBe('2026-11-13T02:15:00.000Z') // 08:00 there
  expect(quietUntil('Asia/Kathmandu', { from: '21:00', to: '08:00' }, new Date('2026-11-12T06:00:00Z'))).toBe(undefined)
})
