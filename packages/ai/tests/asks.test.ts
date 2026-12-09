/**
 * Asks and wider yeses, the parts with no AI run. Ways they could go wrong, each checked here:
 * - an ask past its deadline still gets approved (silence must mean no);
 * - a teammate without the money ability approves a refund;
 * - a draft goes out after the customer wrote again, answering the wrong thing;
 * - a wider yes is saved for money or a high-risk ask;
 * - the place a wider yes applies comes from the browser instead of the ask.
 * That an owner card survives a restart needs a real paused run: evals/phone-approvals.
 */
import {
  allowFromAsk,
  allowOptionsOf,
  allowRules,
  approvals,
  conversations,
  eq,
  getDb,
  members,
  messages,
  users,
} from '@harbor/db'
import { expect, it } from 'vitest'
import { ApprovalError, decideApproval } from '../src/index.ts'
import { inDevShop } from './shop.ts'

const queue = { send: async () => undefined } as never

/** The dev shop's owner and one of its chats, and a held ask in it, removed afterwards. */
async function withAsk(
  values: Partial<typeof approvals.$inferInsert>,
  run: (ctx: { id: string; owner: { id: string; name: string }; chat: string }) => Promise<void>,
) {
  const db = getDb()
  const [owner] = await db
    .select({ id: users.id, name: users.name })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .where(eq(members.role, 'owner'))
    .limit(1)
  const [chat] = await db.select({ id: conversations.id }).from(conversations).limit(1)
  if (!owner || !chat) throw new Error('The dev shop needs an owner and a chat')
  const [ask] = await db
    .insert(approvals)
    .values({ kind: 'reply', conversationId: chat.id, summary: 'Test', text: 'Test reply', ...values })
    .returning({ id: approvals.id })
  if (!ask) throw new Error('No ask')
  try {
    await run({ id: ask.id, owner, chat: chat.id })
  } finally {
    await db.delete(approvals).where(eq(approvals.id, ask.id))
  }
}

it('refuses an ask past its deadline, and marks it expired', () =>
  inDevShop(() =>
    withAsk({ expiresAt: new Date(Date.now() - 60_000) }, async ({ id, owner }) => {
      await expect(decideApproval(getDb(), queue, id, { ...owner, money: true }, { approve: true })).rejects.toThrow(
        /expired/,
      )
      const [row] = await getDb().select({ status: approvals.status }).from(approvals).where(eq(approvals.id, id))
      expect(row?.status).toBe('expired')
    }),
  ))

it('keeps refunds for teammates who may handle money', () =>
  inDevShop(() =>
    withAsk({ kind: 'refund', summary: 'Refund 100', risk: 'high' }, async ({ id, owner }) => {
      await expect(
        decideApproval(getDb(), queue, id, { ...owner, money: false }, { approve: true }),
      ).rejects.toBeInstanceOf(ApprovalError)
      const [row] = await getDb().select({ status: approvals.status }).from(approvals).where(eq(approvals.id, id))
      expect(row?.status).toBe('pending')
    }),
  ))

it('doesn’t send a draft once the customer wrote again, unless a teammate edited it', () =>
  inDevShop(() =>
    withAsk({ createdAt: new Date(Date.now() - 60_000) }, async ({ id, owner, chat }) => {
      const db = getDb()
      const [newer] = await db
        .insert(messages)
        .values({
          conversationId: chat,
          direction: 'inbound',
          senderType: 'contact',
          status: 'received',
          content: 'Actually, make it blue',
        })
        .returning({ id: messages.id })
      try {
        await expect(decideApproval(db, queue, id, { ...owner, money: true }, { approve: true })).rejects.toThrow(
          /wrote again/,
        )
      } finally {
        if (newer) await db.delete(messages).where(eq(messages.id, newer.id))
      }
    }),
  ))

it('offers wider yeses only where they can apply, and works out their place from the ask', () =>
  inDevShop(async () => {
    const base = { payload: {}, requestedByUserId: 'u1' }
    // Money and high risk: once, every time.
    expect(allowOptionsOf({ ...base, kind: 'refund', source: 'chat', risk: 'high' })).toBeNull()
    expect(
      allowOptionsOf({
        ...base,
        kind: 'change',
        source: 'assistant',
        risk: 'low',
        payload: { toolName: 'apply-payout', agentKey: 'assistant', chat: 'c1' },
      }),
    ).toBeNull()
    expect(allowOptionsOf({ ...base, kind: 'question', source: 'assistant', risk: 'low' })).toBeNull()
    // A follow-up from a customer chat: the Sales agent, never one chat.
    expect(allowOptionsOf({ ...base, kind: 'nudge', source: 'chat', risk: 'low' })).toEqual({
      chat: false,
      agent: 'sales',
    })
    // An owner card: this teammate's chat, or the agent that asked.
    const card = {
      ...base,
      kind: 'change' as const,
      source: 'assistant' as const,
      risk: 'low' as const,
      payload: { toolName: 'update-price', agentKey: 'catalogue', chat: 'c1' },
    }
    expect(allowOptionsOf(card)).toEqual({ chat: true, agent: 'catalogue' })
    const db = getDb()
    const rule = await allowFromAsk(db, card, { scope: 'chat' }, (await ownerId()) ?? '')
    try {
      expect(rule).toMatchObject({ action: 'update-price', scope: 'chat', scopeId: 'u1:c1' })
    } finally {
      await db.delete(allowRules).where(eq(allowRules.id, rule.id))
    }
    await expect(
      allowFromAsk(db, { ...base, kind: 'refund', source: 'chat', risk: 'high' }, { scope: 'agent', days: 30 }, 'x'),
    ).rejects.toThrow(/always asks/)
  }))

async function ownerId() {
  const [owner] = await getDb().select({ id: members.userId }).from(members).where(eq(members.role, 'owner')).limit(1)
  return owner?.id
}
