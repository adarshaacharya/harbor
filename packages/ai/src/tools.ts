import { createTool } from '@mastra/core/tools'
import { conversations, eq, getDb, searchProducts, sql } from '@omni/db'
import { z } from 'zod'

/** Request-context keys the worker sets before each agent run. */
export type AgentContext = { conversationId: string; contactId: string }

function conversationIdFrom(context: { requestContext?: { get(key: string): unknown } }) {
  const id = context.requestContext?.get('conversationId')
  if (typeof id !== 'string') throw new Error('conversationId missing from request context')
  return id
}

export const addLabelTool = createTool({
  id: 'add-label',
  description: 'Add a short label to the current conversation, e.g. "lead", "order", "complaint", "price-question".',
  inputSchema: z.object({
    label: z.string().min(1).max(40).describe('Lowercase label, words joined by hyphens'),
  }),
  outputSchema: z.object({ ok: z.boolean() }),
  execute: async ({ label }, context) => {
    const conversationId = conversationIdFrom(context)
    await getDb()
      .update(conversations)
      .set({ labels: sql`array(select distinct unnest(${conversations.labels} || array[${label}]::text[]))` })
      .where(eq(conversations.id, conversationId))
    return { ok: true }
  },
})

export const handoverTool = createTool({
  id: 'handover-to-human',
  description:
    'Hand the conversation to a human teammate. Use when the customer asks for a person, is upset, ' +
    'or when you cannot answer confidently. Stops AI replies on this conversation.',
  inputSchema: z.object({
    reason: z.string().max(300).describe('Why a human is needed, shown to the teammate'),
  }),
  outputSchema: z.object({ ok: z.boolean() }),
  execute: async ({ reason }, context) => {
    const conversationId = conversationIdFrom(context)
    await getDb()
      .update(conversations)
      .set({ aiEnabled: false, status: 'pending' })
      .where(eq(conversations.id, conversationId))
    console.info(`[ai] handover on ${conversationId}: ${reason}`)
    return { ok: true }
  },
})

export const searchProductsTool = createTool({
  id: 'search-products',
  description:
    'Search the product catalogue by name, type, colour or size. Returns matching products with each ' +
    "variant's price, currency and stock. Always call this before mentioning any price or availability.",
  inputSchema: z.object({
    query: z.string().min(1).max(200).describe('What the customer is looking for, e.g. "red kurta XL"'),
  }),
  outputSchema: z.object({
    results: z.array(
      z.object({
        name: z.string(),
        description: z.string().nullable(),
        currency: z.string(),
        variants: z.array(z.object({ label: z.string(), price: z.number(), inStock: z.boolean(), stock: z.number() })),
      }),
    ),
  }),
  execute: async ({ query }) => {
    const found = await searchProducts(getDb(), query)
    return {
      results: found.map((p) => ({
        name: p.name,
        description: p.description,
        currency: p.currency,
        variants: p.variants.map((v) => ({ label: v.label, price: v.price, inStock: v.stock > 0, stock: v.stock })),
      })),
    }
  },
})
