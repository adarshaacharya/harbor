/**
 * Phone approvals, the parts with no AI run: the reminder sees a waiting card or plan and stops seeing it once
 * answered; a held draft decided twice (two phones, or the notification and the app) is handled once; only draft
 * replies get Approve on the notification. That a card is answered only by the teammate whose chat paused it needs a
 * real paused run: evals/phone-approvals.
 */
import { approvals, conversations, eq, getDb, members, users } from '@omni/db'
import { ONE_TAP_APPROVALS } from '@omni/shared'
import { expect, it } from 'vitest'
import { waitingIn } from '../../../apps/server/src/ask-reminders.ts'
import { ApprovalError, decideApproval } from '../src/index.ts'
import { inDevShop } from './shop.ts'

const chat = (parts: unknown[]) => [{ id: 'a', role: 'assistant', parts }] as Parameters<typeof waitingIn>[0]

it('reminder: finds a card waiting, with its title', () => {
  const found = waitingIn(
    chat([
      {
        type: 'tool-updateStock',
        toolCallId: 't1',
        state: 'approval-requested',
        input: { title: 'Change stock?' },
        approval: { id: 'run-1::t1' },
      },
    ]),
  )
  expect(found).toEqual({ runId: 'run-1', title: 'Change stock?' })
})

it('reminder: finds a plan waiting, and not one already answered', () => {
  expect(
    waitingIn(chat([{ type: 'data-tool-call-suspended', data: { runId: 'run-2', suspendPayload: { title: 'Eid' } } }]))
      ?.runId,
  ).toBe('run-2')
  expect(waitingIn(chat([{ type: 'data-tool-call-suspended', data: { runId: 'run-2', resumed: true } }]))).toBeNull()
})

it('handles a draft decided twice once', () =>
  inDevShop(async () => {
    const db = getDb()
    const [owner] = await db
      .select({ id: users.id, name: users.name })
      .from(members)
      .innerJoin(users, eq(users.id, members.userId))
      .where(eq(members.role, 'owner'))
      .limit(1)
    if (!owner) throw new Error('The dev shop needs an owner')
    const [conversation] = await db.select({ id: conversations.id }).from(conversations).limit(1)
    if (!conversation) throw new Error('The dev shop needs a chat')
    const [draft] = await db
      .insert(approvals)
      .values({ kind: 'reply', conversationId: conversation.id, summary: 'Test draft', text: 'Test draft' })
      .returning({ id: approvals.id })
    if (!draft) throw new Error('No draft')
    const queue = { send: async () => undefined } as never
    try {
      await decideApproval(db, queue, draft.id, { ...owner, money: true }, { approve: false })
      await expect(
        decideApproval(db, queue, draft.id, { ...owner, money: true }, { approve: false }),
      ).rejects.toBeInstanceOf(ApprovalError)
    } finally {
      await db.delete(approvals).where(eq(approvals.id, draft.id))
    }
  }))

it('gives only draft replies Approve on the notification; money opens the app', () => {
  expect(ONE_TAP_APPROVALS).toContain('reply')
  for (const kind of ['payment_link', 'payment_check', 'refund', 'order_change', 'custom_action', 'return'] as const)
    expect(ONE_TAP_APPROVALS).not.toContain(kind)
})
