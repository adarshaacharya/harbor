import { createCodeMode, createTool } from '@mastra/core/tools'
import { QuickJsCodeModeTransport } from '@mastra/quickjs'
import { getDb, sql } from '@omni/db'
import { z } from 'zod'

/**
 * Code Mode for the owner's assistant and routines: the AI writes a short program over these read-only data tools
 * and the app runs it in a QuickJS (WebAssembly) isolate with no network, files or Node, so totals and comparisons
 * are exact. Nothing here can change data or message anyone; those stay approval-gated tools. Never given to the
 * customer-facing AI.
 */

const rows = async <T>(query: ReturnType<typeof sql>) =>
  (await getDb().execute<T & Record<string, unknown>>(query)).rows as T[]

const MAX_ROWS = 2000
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .describe('YYYY-MM-DD, in the shop’s time zone')

const ordersData = createTool({
  id: 'orders',
  description:
    'Orders with their items, newest first, up to 2000. Meanings: status pending (placed, not yet confirmed), ' +
    'confirmed, fulfilled (delivered), cancelled. paymentStatus paid or unpaid; cash on delivery stays unpaid until ' +
    'delivered and marked paid. Sales means orders that are not cancelled. total = subtotal + deliveryFee. Amounts ' +
    'are numbers in the order’s currency.',
  inputSchema: z.object({
    from: day.optional(),
    to: day.optional().describe('Inclusive'),
    status: z.enum(['pending', 'confirmed', 'fulfilled', 'cancelled']).optional(),
    paymentStatus: z.enum(['paid', 'unpaid']).optional(),
  }),
  execute: async ({ from, to, status, paymentStatus }) => {
    const found = await rows<{
      number: number
      status: string
      paymentStatus: string
      paymentMethod: string | null
      subtotal: number
      deliveryFee: number
      total: number
      currency: string
      city: string | null
      customerId: string
      customerName: string | null
      createdAt: string
      items: { product: string; variant: string; quantity: number; unitPrice: number }[]
    }>(sql`
      select o.number, o.status, o.payment_status as "paymentStatus", o.payment_method as "paymentMethod",
        o.subtotal::float as subtotal, o.delivery_fee::float as "deliveryFee", o.total::float as total, o.currency,
        o.city, o.contact_id as "customerId", coalesce(o.customer_name, c.name) as "customerName",
        to_char(o.created_at, 'YYYY-MM-DD"T"HH24:MI') as "createdAt",
        coalesce((select json_agg(json_build_object('product', oi.product_name, 'variant', oi.variant_label,
          'quantity', oi.quantity, 'unitPrice', oi.unit_price::float)) from order_items oi where oi.order_id = o.id), '[]') as items
      from orders o join contacts c on c.id = o.contact_id
      where ${from ? sql`o.created_at >= ${from}::date` : sql`true`}
        and ${to ? sql`o.created_at < ${to}::date + 1` : sql`true`}
        and ${status ? sql`o.status = ${status}` : sql`true`}
        and ${paymentStatus ? sql`o.payment_status = ${paymentStatus}` : sql`true`}
      order by o.created_at desc limit ${MAX_ROWS}`)
    return { orders: found, truncated: found.length === MAX_ROWS }
  },
})

const customersData = createTool({
  id: 'customers',
  description:
    'Customers with their buying summary, up to 2000. stage: new, regular, one_time, at_risk (late for their usual ' +
    'order), lapsed, window_shopper (asked, never ordered), lead. orders and spent count orders that were not ' +
    'cancelled. Dates are YYYY-MM-DD.',
  inputSchema: z.object({}),
  execute: async () => {
    const found = await rows<{
      id: string
      name: string | null
      phone: string | null
      stage: string | null
      vip: boolean | null
      orders: number | null
      spent: number | null
      lastOrder: string | null
      nextDue: string | null
      optedOut: boolean
    }>(sql`
      select c.id, c.name, c.phone, ci.stage, ci.vip, ci.orders, ci.total_spent::float as spent,
        to_char(ci.last_order_at, 'YYYY-MM-DD') as "lastOrder", to_char(ci.next_due_at, 'YYYY-MM-DD') as "nextDue",
        c.opted_out_at is not null as "optedOut"
      from contacts c left join customer_insights ci on ci.contact_id = c.id
      order by ci.total_spent desc nulls last limit ${MAX_ROWS}`)
    return { customers: found, truncated: found.length === MAX_ROWS }
  },
})

const productsData = createTool({
  id: 'products',
  description: 'Every product variant with its price and stock. Inactive products are marked.',
  inputSchema: z.object({}),
  execute: async () => ({
    products: await rows<{
      product: string
      variant: string
      price: number
      currency: string
      stock: number
      active: boolean
    }>(sql`
      select p.name as product, v.label as variant, v.price::float as price, p.currency, v.stock, p.active
      from product_variants v join products p on p.id = v.product_id order by p.name, v.label limit ${MAX_ROWS}`),
  }),
})

const chatsData = createTool({
  id: 'chats',
  description:
    'Chats (one per customer conversation), newest first, up to 2000: channel, status (open, pending = waiting for ' +
    'the team, resolved), whether the AI is answering, labels, and when the last message was.',
  inputSchema: z.object({ from: day.optional(), to: day.optional() }),
  execute: async ({ from, to }) => ({
    chats: await rows<{
      customerId: string
      customer: string | null
      channel: string
      status: string
      aiAnswering: boolean
      labels: string[]
      lastMessageAt: string | null
    }>(sql`
      select c.contact_id as "customerId", coalesce(ct.name, ct.phone) as customer, i.channel, c.status,
        c.ai_enabled as "aiAnswering", c.labels, to_char(c.last_message_at, 'YYYY-MM-DD"T"HH24:MI') as "lastMessageAt"
      from conversations c join contacts ct on ct.id = c.contact_id join inboxes i on i.id = c.inbox_id
      where ${from ? sql`c.last_message_at >= ${from}::date` : sql`true`}
        and ${to ? sql`c.last_message_at < ${to}::date + 1` : sql`true`}
      order by c.last_message_at desc nulls last limit ${MAX_ROWS}`),
  }),
})

export const CODE_MODE_TOOLS = {
  orders: ordersData,
  customers: customersData,
  products: productsData,
  chats: chatsData,
}

/** The code tool and its instructions, built once per process. */
export const ownerCodeMode = createCodeMode(
  {
    id: 'run-analysis',
    tools: CODE_MODE_TOOLS,
    timeout: 15_000,
  },
  new QuickJsCodeModeTransport({ memoryLimitMb: 128 }),
)
