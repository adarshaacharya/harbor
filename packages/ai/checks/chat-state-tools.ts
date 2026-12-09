import { writeFileSync } from 'node:fs'
import {
  aiActivity,
  allowRules,
  approvals,
  contactIdentities,
  contacts,
  conversations,
  eq,
  getDb,
  inArray,
  inboxes,
  inShop,
  notifications,
  orderAccess,
  orders,
  sql,
} from '@harbor/db'
import { log } from '@harbor/log'
import { Agent } from '@mastra/core/agent'
import { RequestContext } from '@mastra/core/request-context'
import { createTool } from '@mastra/core/tools'
import { MockLanguageModelV3 } from 'ai/test'
import { z } from 'zod'
import { ChatStateTools } from '../src/guardrails/chat-state-tools.ts'
import { confirmOrderTool } from '../src/order-tools.ts'
import { findOrderTool } from '../src/tools.ts'

/**
 * Tools that unlock by chat state, with no AI, in the dev shop on made-up customers and orders (removed afterwards):
 *   - how a chat proves an order is the customer's: placed by them (own), their WhatsApp number on it (channel), or
 *     its number and phone typed in the chat (claimed); a stranger gets nothing;
 *   - which order tools a step offers: a new visitor gets none to cancel, return or pay later; proving an order with
 *     the real find-order tool unlocks cancel at the next step of the same reply; a sent order offers returns, money
 *     owed offers pay-by;
 *   - a claimed order's change goes to the team even when the shop lets the AI confirm orders on its own.
 * A scripted model stands in for the AI and records the tools it was offered. Writes chat-state-tools.report.json.
 *
 *   pnpm --filter @harbor/ai check:chat-state-tools
 */
const results: { check: string; ok: boolean; detail: string }[] = []
const check = (name: string, ok: boolean, detail = '') => {
  results.push({ check: name, ok, detail })
  log.info(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}

/** The tools the model was offered on each call. */
let offered: string[][] = []
/** What the scripted model does on each call of a run: call a tool, or answer. */
let script: ({ tool: string; input: unknown } | null)[] = []
const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 5, text: 5, reasoning: 0 },
}
const model = new MockLanguageModelV3({
  provider: 'check',
  modelId: 'scripted',
  doStream: async (options) => {
    const step = offered.length
    offered.push((options.tools ?? []).map((t) => t.name).sort())
    const next = script[step]
    const parts = next
      ? [
          { type: 'stream-start' as const, warnings: [] },
          {
            type: 'tool-call' as const,
            toolCallId: `c${step}`,
            toolName: next.tool,
            input: JSON.stringify(next.input),
          },
          { type: 'finish' as const, finishReason: { unified: 'tool-calls' as const, raw: undefined }, usage },
        ]
      : [
          { type: 'stream-start' as const, warnings: [] },
          { type: 'text-start' as const, id: 't' },
          { type: 'text-delta' as const, id: 't', delta: 'Done.' },
          { type: 'text-end' as const, id: 't' },
          { type: 'finish' as const, finishReason: { unified: 'stop' as const, raw: undefined }, usage },
        ]
    return {
      stream: new ReadableStream({
        start(controller) {
          for (const p of parts) controller.enqueue(p)
          controller.close()
        },
      }),
    }
  },
})

/** Stand-ins with the real ids: only whether they are offered matters here. find-order is the real one. */
const stub = (id: string) =>
  createTool({ id, description: id, inputSchema: z.object({}).passthrough(), execute: async () => ({ ok: true }) })
const GATED = [
  'cancel-order',
  'change-order',
  'confirm-order',
  'start-return',
  'check-return',
  'pay-by',
  'statement-link',
  'invoice-link',
]
const agent = new Agent({
  id: 'chat-state-check',
  name: 'Chat state check',
  instructions: 'Help the customer.',
  model,
  tools: {
    'find-order': findOrderTool,
    'check-orders': stub('check-orders'),
    ...Object.fromEntries(GATED.map((id) => [id, stub(id)])),
  },
  inputProcessors: [new ChatStateTools()],
})

const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(sql`select shop_id as id from ai_settings limit 1`)
const shop = shops[0]
if (!shop) throw new Error('No shop in the dev database')

await inShop(shop.id, async () => {
  const [inbox] = await db.select({ id: inboxes.id }).from(inboxes).limit(1)
  if (!inbox) throw new Error('The dev shop needs an inbox')
  const [{ top = 0 } = {}] = await db.select({ top: sql<number>`coalesce(max(${orders.number}), 0)::int` }).from(orders)
  const base = top + 5000
  const contactIds: string[] = []
  const chatIds: string[] = []
  const orderIds: string[] = []
  const ruleIds: string[] = []

  const customer = async (name: string, whatsapp?: string) => {
    const [c] = await db
      .insert(contacts)
      .values({ name: `${name} (chat-state check)` })
      .returning({ id: contacts.id })
    if (!c) throw new Error('No contact')
    contactIds.push(c.id)
    if (whatsapp)
      await db.insert(contactIdentities).values({ contactId: c.id, channel: 'whatsapp', externalId: whatsapp })
    const [chat] = await db
      .insert(conversations)
      .values({ inboxId: inbox.id, contactId: c.id })
      .returning({ id: conversations.id })
    if (!chat) throw new Error('No chat')
    chatIds.push(chat.id)
    return { contactId: c.id, conversationId: chat.id }
  }
  const order = async (contactId: string, n: number, fields: Partial<typeof orders.$inferInsert> = {}) => {
    const [o] = await db
      .insert(orders)
      .values({ number: base + n, contactId, currency: 'NPR', total: 1500, createdBy: 'ai', ...fields })
      .returning({ id: orders.id })
    if (!o) throw new Error('No order')
    orderIds.push(o.id)
    return o.id
  }
  const context = (chat: { contactId: string; conversationId: string }) => {
    const rc = new RequestContext()
    rc.set('conversationId', chat.conversationId)
    rc.set('contactId', chat.contactId)
    return rc
  }
  const run = async (chat: { contactId: string; conversationId: string }, steps: typeof script) => {
    offered = []
    script = steps
    const stream = await agent.stream('Hi', { requestContext: context(chat), maxSteps: 4 })
    await stream.getFullOutput()
    return offered
  }
  const has = (tools: string[] | undefined, id: string) => Boolean(tools?.includes(id))

  try {
    // Sita placed two orders herself: one waiting, one delivered and not paid (on credit).
    const sita = await customer('Sita')
    await order(sita.contactId, 1, { phone: '+9779800099456' })
    await order(sita.contactId, 2, {
      phone: '+9779800099456',
      status: 'fulfilled',
      fulfilledAt: new Date(),
      deliveredAt: new Date(),
    })
    // Ram writes on WhatsApp from the number on a sent website order placed under another profile.
    const ram = await customer('Ram', '9779800099123')
    const other = await customer('Someone else')
    await order(other.contactId, 3, { phone: '+9779800099123', status: 'fulfilled', fulfilledAt: new Date() })
    // A stranger, and someone who knows Sita's order number and phone.
    const stranger = await customer('Stranger')
    const knower = await customer('Knower')

    // 1. How each chat proved the order.
    const trustOf = async (chat: { contactId: string; conversationId: string }, n: number) =>
      (await orderAccess(db, { ...chat, orderNumber: base + n }))?.trust ?? null
    check('her own order is "own"', (await trustOf(sita, 1)) === 'own', String(await trustOf(sita, 1)))
    check(
      'an order with their WhatsApp number is "channel"',
      (await trustOf(ram, 3)) === 'channel',
      String(await trustOf(ram, 3)),
    )
    check('a stranger can’t reach it', (await trustOf(stranger, 1)) === null, String(await trustOf(stranger, 1)))

    // 2. A new visitor: nothing to cancel, return or pay later; proving an order unlocks cancel at the next step.
    const steps = await run(knower, [{ tool: 'find-order', input: { orderNumber: base + 1, phone: '9800099456' } }])
    check(
      'a new visitor is offered no order actions',
      GATED.every((id) => !has(steps[0], id)) && has(steps[0], 'find-order') && has(steps[0], 'check-orders'),
      JSON.stringify(steps[0]),
    )
    check(
      'after find-order proves an order, the next step offers cancel and change',
      has(steps[1], 'cancel-order') && has(steps[1], 'change-order') && has(steps[1], 'invoice-link'),
      JSON.stringify(steps[1]),
    )
    check(
      'a waiting order offers no returns or pay-later',
      !has(steps[1], 'start-return') && !has(steps[1], 'pay-by'),
      JSON.stringify(steps[1]),
    )
    check(
      'typing the number and phone is "claimed"',
      (await trustOf(knower, 1)) === 'claimed',
      String(await trustOf(knower, 1)),
    )

    // 3. Sent and owed orders.
    const ramSteps = await run(ram, [])
    check(
      'a sent order (by WhatsApp number) offers returns, not cancel',
      has(ramSteps[0], 'start-return') && !has(ramSteps[0], 'cancel-order'),
      JSON.stringify(ramSteps[0]),
    )
    const sitaSteps = await run(sita, [])
    check(
      'money owed on credit offers pay-by and the statement',
      has(sitaSteps[0], 'pay-by') && has(sitaSteps[0], 'statement-link'),
      JSON.stringify(sitaSteps[0]),
    )
    check('a visitor with nothing owed is not offered pay-by', !has(ramSteps[0], 'pay-by'), JSON.stringify(ramSteps[0]))

    // 4. The shop lets the AI confirm orders on its own (Always allow), yet a claimed order goes to the team.
    const [rule] = await db
      .insert(allowRules)
      .values({
        action: 'orderChanges',
        scope: 'agent',
        scopeId: 'sales',
        until: new Date(Date.now() + 3_600_000),
      })
      .returning({ id: allowRules.id })
    if (rule) ruleIds.push(rule.id)
    const confirm = (chat: typeof sita) =>
      // biome-ignore lint/suspicious/noExplicitAny: Mastra's tool execute takes its own context type
      (confirmOrderTool.execute as any)(
        { orderNumber: base + 1, why: 'check' },
        { requestContext: context(chat) },
      ) as Promise<{ ok: boolean; status?: string; note: string }>
    const claimed = await confirm(knower)
    const [card] = await db
      .select({ summary: approvals.summary })
      .from(approvals)
      .where(eq(approvals.conversationId, knower.conversationId))
    check(
      'confirming a claimed order goes to the team, marked as opened with its number and phone',
      claimed.status === 'waiting for the team' && Boolean(card?.summary.includes('opened with its number and phone')),
      `${JSON.stringify(claimed)} · ${card?.summary}`,
    )
    const own = await confirm(sita).catch((err: Error) => ({ ok: false, status: 'error', note: err.message }))
    check('her own order is not sent to the team', own.status !== 'waiting for the team', JSON.stringify(own))
  } finally {
    if (ruleIds.length) await db.delete(allowRules).where(inArray(allowRules.id, ruleIds))
    if (chatIds.length) {
      await db.delete(approvals).where(inArray(approvals.conversationId, chatIds))
      await db.delete(notifications).where(inArray(notifications.conversationId, chatIds))
      await db.delete(aiActivity).where(inArray(aiActivity.conversationId, chatIds))
    }
    if (orderIds.length) {
      await db.delete(notifications).where(inArray(notifications.orderId, orderIds))
      await db.delete(orders).where(inArray(orders.id, orderIds))
    }
    if (chatIds.length) await db.delete(conversations).where(inArray(conversations.id, chatIds))
    if (contactIds.length) await db.delete(contacts).where(inArray(contacts.id, contactIds))
  }
})

writeFileSync(new URL('./chat-state-tools.report.json', import.meta.url), `${JSON.stringify(results, null, 2)}\n`)
const failed = results.filter((r) => !r.ok).length
log.info(`${results.length - failed}/${results.length} passed`)
process.exit(failed ? 1 : 0)
