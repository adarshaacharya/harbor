import { createTool } from '@mastra/core/tools'
import {
  conversations,
  eq,
  getDb,
  labels,
  listOrders,
  mergeCustomerProfile,
  OrderError,
  placeOrder,
  searchProducts,
  sql,
} from '@omni/db'
import { formatMoney } from '@omni/shared'
import { z } from 'zod'

/** Request-context keys the worker sets before each agent run. */
export type AgentContext = { conversationId: string; contactId: string }

type ToolContext = { requestContext?: { get(key: string): unknown } }

function fromContext(context: ToolContext, key: keyof AgentContext) {
  const id = context.requestContext?.get(key)
  if (typeof id !== 'string') throw new Error(`${key} missing from request context`)
  return id
}

const conversationIdFrom = (context: ToolContext) => fromContext(context, 'conversationId')

async function addLabel(conversationId: string, label: string) {
  // New labels the AI invents show up in label settings, where the team can recolour or merge them.
  await getDb().insert(labels).values({ name: label, createdBy: 'ai' }).onConflictDoNothing()
  await getDb()
    .update(conversations)
    .set({ labels: sql`array(select distinct unnest(${conversations.labels} || array[${label}]::text[]))` })
    .where(eq(conversations.id, conversationId))
}

export const addLabelTool = createTool({
  id: 'add-label',
  description: 'Add a short label to the current conversation, e.g. "lead", "order", "complaint", "price-question".',
  inputSchema: z.object({
    label: z.string().min(1).max(40).describe('Lowercase label, words joined by hyphens'),
  }),
  outputSchema: z.object({ ok: z.boolean() }),
  execute: async ({ label }, context) => {
    await addLabel(conversationIdFrom(context), label)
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
        variants: z.array(
          z.object({
            variantId: z.string(),
            label: z.string(),
            price: z.number(),
            inStock: z.boolean(),
            stock: z.number(),
          }),
        ),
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
        variants: p.variants.map((v) => ({
          variantId: v.id,
          label: v.label,
          price: v.price,
          inStock: v.stock > 0,
          stock: v.stock,
        })),
      })),
    }
  },
})

export const updateCustomerProfileTool = createTool({
  id: 'update-customer-profile',
  description:
    'Save details the customer has clearly shared about themselves, so you remember them next time: ' +
    'name, email, phone, delivery address, city, preferred language, sizes, preferences or useful notes. ' +
    'Only save what the customer actually said; never guess. Send only the fields that are new or changed.',
  inputSchema: z.object({
    name: z.string().max(200).optional(),
    email: z.string().max(200).optional(),
    phone: z.string().max(40).optional(),
    address: z.string().max(300).optional().describe('Delivery address as the customer wrote it'),
    city: z.string().max(100).optional(),
    language: z.string().max(60).optional().describe('e.g. "Romanised Nepali", "English", "Hindi"'),
    sizes: z
      .record(z.string(), z.string())
      .optional()
      .describe('Sizes by product type, e.g. { "kurta": "XL", "shoes": "42" }'),
    preferences: z.array(z.string().max(120)).max(10).optional().describe('e.g. "likes red", "prefers cotton"'),
    notes: z.array(z.string().max(300)).max(5).optional().describe('e.g. "prefers cash on delivery"'),
  }),
  outputSchema: z.object({ ok: z.boolean() }),
  execute: async (input, context) => {
    const saved = await mergeCustomerProfile(getDb(), fromContext(context, 'contactId'), input)
    return { ok: Boolean(saved) }
  },
})

export const placeOrderTool = createTool({
  id: 'place-order',
  description:
    'Place the order once the customer has confirmed the items, quantities and total. The order waits for a ' +
    'teammate to approve it. Calling this again before approval replaces the pending order with the new one, ' +
    'so always send the full order. Prices are taken from the catalogue.',
  inputSchema: z.object({
    items: z
      .array(
        z.object({
          variantId: z.string().describe('variantId from search-products'),
          quantity: z.number().int().min(1).max(99),
        }),
      )
      .min(1)
      .max(20),
    customerName: z.string().max(200),
    phone: z.string().max(40),
    address: z.string().max(300).describe('Delivery address as the customer wrote it'),
    city: z.string().max(80).optional().describe('City or town of the address, e.g. "Lalitpur"'),
    paymentMethod: z.string().max(60).optional().describe('Only if the customer said, e.g. "cash on delivery"'),
    notes: z.string().max(500).optional().describe('Anything the team should know, e.g. "gift wrap"'),
  }),
  outputSchema: z.object({
    ok: z.boolean(),
    error: z.string().optional(),
    orderNumber: z.number().optional(),
    status: z.string().optional(),
    total: z.string().optional(),
    replacedPendingOrder: z.boolean().optional(),
  }),
  execute: async (input, context) => {
    const conversationId = conversationIdFrom(context)
    const contactId = fromContext(context, 'contactId')
    const db = getDb()
    try {
      const order = await placeOrder(db, { ...input, contactId, conversationId, createdBy: 'ai' })
      await addLabel(conversationId, 'order')
      // Remember delivery details for next time, so the customer is not asked again.
      await mergeCustomerProfile(db, contactId, {
        name: input.customerName,
        phone: input.phone,
        address: input.address,
        ...(input.city ? { city: input.city } : {}),
      })
      return {
        ok: true,
        orderNumber: order.number,
        status: 'awaiting approval by the team',
        total: formatMoney(order.total, order.currency),
        replacedPendingOrder: order.updated,
      }
    } catch (err) {
      if (err instanceof OrderError) return { ok: false, error: err.message }
      throw err
    }
  },
})

const orderStatusText = {
  pending: 'received, waiting for the team to confirm',
  confirmed: 'confirmed, being prepared',
  fulfilled: 'fulfilled (sent or handed over)',
  cancelled: 'cancelled',
} as const

export const checkOrdersTool = createTool({
  id: 'check-orders',
  description: "List this customer's recent orders with their status, items and totals.",
  inputSchema: z.object({}),
  outputSchema: z.object({
    orders: z.array(
      z.object({
        orderNumber: z.number(),
        status: z.string(),
        items: z.array(z.string()),
        total: z.string(),
        placedAt: z.string(),
        cancelReason: z.string().nullable(),
      }),
    ),
  }),
  execute: async (_input, context) => {
    const found = await listOrders(getDb(), { contactId: fromContext(context, 'contactId'), limit: 5 })
    return {
      orders: found.map((o) => ({
        orderNumber: o.number,
        status: orderStatusText[o.status],
        items: o.lines.map(
          (l) => `${l.quantity} × ${l.productName}${l.variantLabel === 'Default' ? '' : ` (${l.variantLabel})`}`,
        ),
        total: formatMoney(o.total, o.currency),
        placedAt: o.createdAt.slice(0, 10),
        cancelReason: o.cancelReason,
      })),
    }
  },
})
