import { and, askOwner, eq, getDb, goals, searchProducts } from '@harbor/db'
import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { endFollowUp } from './follow-ups/run.ts'
import { restockRoutine, startRequestFollowUp, startRestockFollowUp } from './routines/follow-up.ts'
import { missingField, noteMissing } from './tools.ts'

type ToolContext = { requestContext?: { get(key: string): unknown; set(key: string, value: unknown): void } }

/** What a goal step decided, for the worker to act on after the run. */
export type GoalDecision =
  | { type: 'wait'; hours: number; reason: string }
  | { type: 'done'; outcome: string }
  | { type: 'give_up'; reason: string }

/** The goal a scheduled step works on (set by the worker), absent in live chat. */
export type GoalStep = { id: string; objective: string; kind: string; attempt: number; maxAttempts: number }

/** Active goals in the chat as the AI sees them, numbered from 1. */
export type ChatGoal = { id: string; objective: string }

const isTest = (context: ToolContext) => context.requestContext?.get('test') === true
const step = (context: ToolContext) => context.requestContext?.get('goal') as GoalStep | undefined
const decide = (context: ToolContext, decision: GoalDecision) => context.requestContext?.set('goalDecision', decision)

export const goalWaitTool = createTool({
  id: 'goal-wait',
  outputValidation: 'warn',
  description:
    'Goal steps only: send nothing now and look again later, e.g. when the customer said they will pay tonight ' +
    'or a teammate is handling it.',
  inputSchema: z.object({
    hours: z.number().min(1).max(72),
    reason: z.string().min(3).max(200).describe('Why waiting is right, e.g. "Said she will pay after 6pm"'),
  }),
  outputSchema: z.object({ ok: z.boolean() }),
  execute: async ({ hours, reason }, context) => {
    decide(context, { type: 'wait', hours, reason })
    return { ok: true }
  },
})

export const goalGiveUpTool = createTool({
  id: 'goal-give-up',
  outputValidation: 'warn',
  description:
    'Goal steps only: stop working on the goal and tell the team, when it cannot be reached (the customer ' +
    'declined, wants something you cannot do, or asked not to be contacted).',
  inputSchema: z.object({ reason: z.string().min(3).max(300) }),
  outputSchema: z.object({ ok: z.boolean() }),
  execute: async ({ reason }, context) => {
    decide(context, { type: 'give_up', reason })
    return { ok: true }
  },
})

export const goalDoneTool = createTool({
  id: 'goal-done',
  outputValidation: 'warn',
  description:
    'Mark a goal reached or no longer needed, e.g. the customer paid, chose cash on delivery, or cancelled. ' +
    'In live chat pass the goal number from the list of active goals.',
  inputSchema: z.object({
    goal: z.number().int().min(1).optional().describe('Number of the goal in the active goals list (live chat)'),
    outcome: z.string().min(3).max(300).describe('What happened, e.g. "Customer will pay cash on delivery"'),
  }),
  outputSchema: z.object({ ok: z.boolean(), error: z.string().optional() }),
  execute: async ({ goal, outcome }, context) => {
    if (step(context)) {
      decide(context, { type: 'done', outcome })
      return { ok: true }
    }
    const listed = (context.requestContext?.get('chatGoals') as ChatGoal[] | undefined) ?? []
    const target = listed[(goal ?? 1) - 1]
    if (!target) return { ok: false, error: 'No such goal in this chat' }
    if (isTest(context)) return { ok: true }
    await endFollowUp(target.id, { status: 'done', outcome })
    return { ok: true }
  },
})

export const notifyWhenBackTool = createTool({
  id: 'notify-when-back-in-stock',
  outputValidation: 'warn',
  description:
    'When the customer wants a product or size that is out of stock: remember it, and you will message them ' +
    'yourself as soon as it is restocked. Tell them you will let them know.',
  inputSchema: z.object({
    product: z.string().min(2).describe('Product name as in search-products'),
    variant: z.string().optional().describe('Variant label, e.g. "Red / XL", if they named one'),
  }),
  outputSchema: z.object({ ok: z.boolean(), error: z.string().optional() }),
  execute: async ({ product, variant }, context) => {
    if (isTest(context)) return { ok: true }
    const conversationId = context.requestContext?.get('conversationId') as string | undefined
    const contactId = context.requestContext?.get('contactId') as string | undefined
    if (!conversationId || !contactId) return { ok: false, error: 'Not in a customer chat' }
    const db = getDb()
    if (!(await restockRoutine())) {
      return { ok: false, error: 'The shop has restock alerts turned off; say a teammate will let them know' }
    }
    const [match] = await searchProducts(db, product, 1)
    if (!match) return { ok: false, error: `No product matches “${product}”` }
    const wanted = variant?.toLowerCase().trim()
    const choice =
      match.variants.find((v) => wanted && v.label.toLowerCase() === wanted) ??
      match.variants.find((v) => wanted && v.label.toLowerCase().includes(wanted)) ??
      (match.variants.length === 1 ? match.variants[0] : undefined)
    if (!choice) return { ok: false, error: `Ask which option of ${match.name} they want` }
    if (choice.stock > 0) return { ok: false, error: `${match.name} (${choice.label}) is in stock now` }
    const [existing] = await db
      .select({ id: goals.id })
      .from(goals)
      .where(and(eq(goals.conversationId, conversationId), eq(goals.variantId, choice.id), eq(goals.status, 'active')))
    if (existing) return { ok: true }
    const name = choice.label === 'Default' ? match.name : `${match.name} (${choice.label})`
    if (!(await startRestockFollowUp({ conversationId, contactId, variantId: choice.id, product: name }))) {
      return { ok: false, error: 'The shop has restock alerts turned off; say a teammate will let them know' }
    }
    return { ok: true }
  },
})

export const notifyWhenCheaperTool = createTool({
  id: 'notify-when-cheaper',
  outputValidation: 'warn',
  description:
    'When the customer asks to hear if a product gets cheaper (or goes on sale): remember it, and you will message ' +
    'them yourself once its price drops below today’s. Tell them you will let them know. Only when they ask.',
  inputSchema: z.object({
    product: z.string().min(2).describe('Product name as in search-products'),
    variant: z.string().optional().describe('Variant label, e.g. "Red / XL", if they named one'),
  }),
  outputSchema: z.object({ ok: z.boolean(), error: z.string().optional() }),
  execute: async ({ product, variant }, context) => {
    if (isTest(context)) return { ok: true }
    const conversationId = context.requestContext?.get('conversationId') as string | undefined
    const contactId = context.requestContext?.get('contactId') as string | undefined
    if (!conversationId || !contactId) return { ok: false, error: 'Not in a customer chat' }
    const db = getDb()
    const [match] = await searchProducts(db, product, 1)
    if (!match) return { ok: false, error: `No product matches “${product}”` }
    const wanted = variant?.toLowerCase().trim()
    const choice =
      match.variants.find((v) => wanted && v.label.toLowerCase() === wanted) ??
      match.variants.find((v) => wanted && v.label.toLowerCase().includes(wanted)) ??
      (match.variants.length === 1 ? match.variants[0] : undefined) ??
      // Options of one product usually share a price: the cheapest stands for them.
      [...match.variants].sort((a, b) => a.price - b.price)[0]
    if (!choice) return { ok: false, error: `Ask which option of ${match.name} they want` }
    const [existing] = await db
      .select({ id: goals.id })
      .from(goals)
      .where(and(eq(goals.conversationId, conversationId), eq(goals.variantId, choice.id), eq(goals.status, 'active')))
    if (existing) return { ok: true }
    const name = choice.label === 'Default' ? match.name : `${match.name} (${choice.label})`
    const started = await startRequestFollowUp({
      conversationId,
      contactId,
      variantId: choice.id,
      product: name,
      belowPrice: choice.price,
    })
    if (!started)
      return { ok: false, error: 'The shop has price-drop alerts turned off; say a teammate will let them know' }
    return { ok: true }
  },
})

export const askOwnerTool = createTool({
  id: 'ask-owner',
  outputValidation: 'warn',
  description:
    'Ask the shop team something only they can decide or know: a special or wholesale price, a discount, a custom ' +
    'order, delivery somewhere unusual, a stock question not in the catalogue. They get it on their phone; when ' +
    'they answer you will pass it on in this chat. Tell the customer you are checking with the team. Do not use it ' +
    'for things your tools or knowledge already answer. When you know what you would say if the team agrees, give ' +
    'it as draft: they can send it as it is with one tap, or answer so you write it again. Nothing is sent until ' +
    'they do.',
  inputSchema: z.object({
    question: z
      .string()
      .min(10)
      .max(400)
      .describe(
        'Self-contained, with the details the owner needs, e.g. "Sita wants 20 cotton kurtas (blue, M) for her boutique. What price per piece?"',
      ),
    draft: z
      .string()
      .max(1000)
      .optional()
      .describe(
        'Your reply to the customer, word for word, if the team agrees, e.g. "Good news, Sita: for 20 pieces we can do NPR 1,800 each."',
      ),
    missing: missingField,
  }),
  outputSchema: z.object({ ok: z.boolean() }),
  execute: async ({ question, draft, missing }, context) => {
    if (isTest(context)) return { ok: true }
    const conversationId = context.requestContext?.get('conversationId') as string | undefined
    if (!conversationId) return { ok: false }
    await askOwner(getDb(), conversationId, question, draft)
    await noteMissing(context, missing)
    return { ok: true }
  },
})
