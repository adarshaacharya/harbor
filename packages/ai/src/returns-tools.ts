import { desc, eq, getDb, getPermissions, returns } from '@harbor/db'
import { RETURN_WANTS } from '@harbor/shared'
import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { judge } from './guardrails/second-opinion.ts'
import {
  acceptReturn,
  askOwnerAboutReturn,
  describeReturn,
  ReturnProblem,
  returnableOrder,
  startReturn,
} from './returns.ts'
import { ruleInput } from './rule-input.ts'
import { runOnce } from './run-once.ts'

type ToolContext = { requestContext?: { get(key: string): unknown } }
const fromContext = (context: ToolContext, key: 'conversationId' | 'contactId') => {
  const id = context.requestContext?.get(key)
  if (typeof id !== 'string') throw new Error(`${key} missing from request context`)
  return id
}
const ids = (context: ToolContext) => ({
  conversationId: fromContext(context, 'conversationId'),
  contactId: fromContext(context, 'contactId'),
})
const isTest = (context: ToolContext) => context.requestContext?.get('test') === true

/**
 * The skill the agent judged by, found the way Mastra's own skill tool finds it (`agent.getSkill`, by the name it
 * was activated with). An unknown name means no auto-accept: the return goes to the owner.
 */
async function agentSkill(name: string) {
  // Loaded on use: the agents import these tools.
  const { getMastra } = await import('./index.ts')
  const skill = await getMastra().getAgentById('sales-agent').getSkill(name.trim())
  return skill ? `${skill.description}\n${skill.instructions}` : null
}

export const checkReturnTool = createTool({
  id: 'check-return',
  description:
    'Before any return or exchange: the facts for one of this customer’s orders. Each line with its key, how many ' +
    'can still be returned and what one cost; days since it was sent (worked out for you: use it, don’t count ' +
    'dates; days since delivered when known); returns already open. Website orders must be opened with find-order first.',
  inputSchema: z.object({ orderNumber: z.number().int().min(1) }),
  execute: async ({ orderNumber }, context) => {
    const db = getDb()
    const order = await returnableOrder(db, ids(context), orderNumber).catch((err) => {
      if (err instanceof Error && err.name === 'ConnectorProblem') return { problem: err.message }
      throw err
    })
    if ('problem' in order) return { ok: false, note: order.problem }
    return {
      ok: true,
      order: {
        orderNumber: order.orderNumber,
        daysSinceShipped: order.daysSinceShipped,
        daysSinceDelivered: order.daysSinceDelivered,
        notSentYet: order.daysSinceShipped === null,
        lines: order.lines.map((l) => ({
          key: l.key,
          item: `${l.name}${l.variant && l.variant !== 'Default' ? ` (${l.variant})` : ''}`,
          ordered: l.ordered,
          canReturn: l.returnable,
          pricePaidEach: l.unitPrice,
        })),
        openReturns: order.openReturns,
      },
      // The shop's rules are a skill the agent loads itself when a chat is about a return.
      note: 'Judge it by the shop’s skill about returns (load it with the skill tool). Without one, take the request; the team decides.',
    }
  },
})

export const startReturnTool = createTool({
  id: 'start-return',
  description:
    'Start a return or exchange once you know the order, which items (keys from check-return), how many, why, and ' +
    'whether they want money back, an exchange (say for what) or a replacement. For damaged or wrong items, get a ' +
    'photo first. Judge it against the shop’s return rules honestly. It tells you whether it is accepted or waiting ' +
    'for the team; never say accepted, refunded or exchanged unless this says so.',
  inputSchema: z.object({
    orderNumber: z.number().int().min(1),
    items: z
      .array(z.object({ key: z.string().min(1), quantity: z.number().int().min(1).max(99) }))
      .min(1)
      .max(20),
    reason: z.string().min(2).max(500).describe('Why, in the customer’s words'),
    wants: z.enum(RETURN_WANTS),
    exchangeFor: z
      .string()
      .max(200)
      .optional()
      .describe('For an exchange: what they want instead, e.g. "same kurta in L"'),
    exchangeVariantId: z
      .string()
      .optional()
      .describe(
        'For an exchange: the variantId of what they want instead, from search-products, so it is kept for them',
      ),
    skill: z
      .string()
      .max(80)
      .optional()
      .describe(
        'The name you activated the shop’s returns skill with (the skill tool’s name); leave out if it has none',
      ),
    fitsRules: z.boolean().describe('Whether this fits the shop’s return rules as written'),
    judgment: z.string().min(3).max(500).describe('One or two lines: which rule it meets or breaks, and why'),
    rule: ruleInput,
  }),
  execute: runOnce('start-return', async (input, context) => {
    if (isTest(context)) return { ok: true, status: 'test run: not saved' }
    const db = getDb()
    let started: Awaited<ReturnType<typeof startReturn>>
    try {
      started = await startReturn(db, ids(context), input)
    } catch (err) {
      if (err instanceof ReturnProblem) return { ok: false, error: err.message }
      throw err
    }
    const { row, daysSinceShipped, trust } = started
    const permissions = await getPermissions(db)
    // The skill the agent says it followed, fetched exactly: the second check judges against the shop's own words.
    const rules = input.skill ? await agentSkill(input.skill) : null
    // "Decide using my rules": only when the agent named a real skill, says it fits, and a second check agrees.
    // Never for an order only opened with its number and phone: anyone with the parcel slip knows both.
    if (permissions.returns === 'auto' && trust !== 'claimed' && row.fitsRules && rules) {
      const agrees = await judge(
        {
          instructions: 'Does this return request clearly fit the shop’s written return rules?',
          criteria: {
            true: 'Every rule that applies is met (time since sent, item condition, kind of item, what they want).',
            false:
              'Any rule is broken or unclear, the rules don’t cover it, or something needed (like a photo) is missing.',
          },
        },
        {
          rules,
          request: describeReturn(row),
          daysSinceShipped,
          photos: row.photos.length,
          agentJudgment: row.judgment,
        },
        'returns',
      ).catch(() => false)
      if (agrees) {
        await acceptReturn(db, null, row.id, { name: 'Shop assistant' })
        return {
          ok: true,
          status: 'accepted',
          note: 'Accepted under the shop’s rules. Tell the customer how to send it back, following the return rules.',
        }
      }
    }
    await askOwnerAboutReturn(db, row, input.rule)
    return {
      ok: true,
      status: 'waiting for the team',
      note: 'Sent to the team. Tell the customer the team will check and reply soon; don’t promise the outcome.',
    }
  }),
})

export const returnStatusTool = createTool({
  id: 'return-status',
  description: 'Where this customer’s returns and exchanges stand, newest first.',
  inputSchema: z.object({}),
  execute: async (_input, context) => {
    const db = getDb()
    const { contactId } = ids(context)
    const rows = await db
      .select()
      .from(returns)
      .where(eq(returns.contactId, contactId))
      .orderBy(desc(returns.createdAt))
      .limit(5)
    const words = {
      asked: 'waiting for the team to decide',
      accepted: 'accepted, waiting for the item to come back',
      declined: 'declined',
      received: 'item back with the shop, being settled',
      closed: 'done',
    } as const
    return {
      returns: rows.map((r) => ({
        request: describeReturn(r),
        status: words[r.state],
        ...(r.state === 'declined' && r.declineNote ? { why: r.declineNote } : {}),
      })),
    }
  },
})
