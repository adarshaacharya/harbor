import { Agent } from '@mastra/core/agent'
import { createTool } from '@mastra/core/tools'
import {
  aiSettings,
  clearAiSettingsCache,
  confirmOrder,
  conversations,
  type Db,
  eq,
  getAiSettingsCached,
  getDb,
  getWorkspace,
  listOrders,
  markOrderPaid,
  messages,
  OrderError,
  orders,
  productVariants,
  sql,
} from '@omni/db'
import { formatMoney, QUEUES, type SendMessageJob } from '@omni/shared'
import { type Action, defineAbilityFor, type Subject } from '@omni/shared/ability'
import { z } from 'zod'
import { resolveModel } from './sales-agent.ts'

/** Who is asking, set by the server for every run, plus the job queue for messages it sends. */
export type AssistantContext = {
  userId: string
  userName: string
  role: string
  queue: { send(name: string, data: object, options?: object): Promise<unknown> }
}

type Ctx = { requestContext?: { get(key: string): unknown } }
const who = (c: Ctx) => ({
  id: String(c.requestContext?.get('userId') ?? ''),
  name: String(c.requestContext?.get('userName') ?? 'A teammate'),
  role: String(c.requestContext?.get('role') ?? 'agent'),
})
const allowed = (c: Ctx, action: Action, subject: Subject) => {
  const u = who(c)
  return defineAbilityFor({ id: u.id, role: u.role }).can(action, subject)
}
const db = () => getDb()
const rows = async <T>(query: ReturnType<typeof sql>) =>
  (await db().execute<T & Record<string, unknown>>(query)).rows as T[]

const confirmed = z
  .boolean()
  .describe('false first, to preview; true only after the user clearly said yes to the preview in this chat')
const preview = (text: string) => ({ ok: false, needsConfirmation: true, preview: text })

const shopStats = createTool({
  id: 'shop-stats',
  description:
    'Chats, AI share, orders and sales for the last N days, the chats waiting right now, and the best sellers.',
  inputSchema: z.object({ days: z.number().int().min(1).max(365).default(7) }),
  execute: async ({ days }) => {
    const since = sql`now() - make_interval(days => ${days})`
    const [chat] = await rows<{ chats: number; ai_alone: number }>(sql`
      select count(distinct m.conversation_id)::int as chats,
        count(distinct m.conversation_id) filter (where not exists (select 1 from messages r where r.conversation_id = m.conversation_id
          and r.sender_type = 'user' and not r.is_private and r.created_at > ${since}))::int as ai_alone
      from messages m where m.direction = 'inbound' and m.created_at > ${since}`)
    const [waiting] = await rows<{ waiting: number }>(sql`
      select count(*)::int as waiting from conversations c where c.status <> 'resolved' and (select m.direction from messages m
        where m.conversation_id = c.id and m.sender_type <> 'system' and not m.is_private order by m.created_at desc limit 1) = 'inbound'`)
    const byStatus = await rows<{ status: string; n: number; total: number; currency: string }>(sql`
      select status, count(*)::int as n, coalesce(sum(total), 0)::float as total, min(currency) as currency
      from orders where created_at > ${since} group by status`)
    const top = await rows<{ name: string; qty: number }>(sql`
      select oi.product_name || case when oi.variant_label = 'Default' then '' else ' (' || oi.variant_label || ')' end as name,
        sum(oi.quantity)::int as qty from order_items oi join orders o on o.id = oi.order_id
      where o.created_at > ${since} and o.status <> 'cancelled' group by 1 order by 2 desc limit 5`)
    const sold = byStatus.filter((s) => s.status !== 'cancelled')
    const currency = byStatus[0]?.currency ?? (await getWorkspace(db())).currency
    return {
      days,
      chats: chat?.chats ?? 0,
      handledByAiAlone: chat?.ai_alone ?? 0,
      waitingForReplyNow: waiting?.waiting ?? 0,
      orders: Object.fromEntries(byStatus.map((s) => [s.status, s.n])),
      sales: formatMoney(
        sold.reduce((n, s) => n + s.total, 0),
        currency,
      ),
      bestSellers: top,
      links: { reports: '/reports', waitingChats: '/inbox' },
    }
  },
})

const findOrders = createTool({
  id: 'find-orders',
  description: 'Recent orders, optionally by status, order number or customer name/phone.',
  inputSchema: z.object({
    status: z.enum(['pending', 'confirmed', 'fulfilled', 'cancelled']).optional(),
    number: z.number().int().optional(),
    customer: z.string().max(80).optional(),
    limit: z.number().int().min(1).max(20).default(10),
  }),
  execute: async ({ status, number, customer, limit }) => {
    const found = await listOrders(db(), { status, limit: number || customer ? 100 : limit })
    const q = customer?.toLowerCase()
    return found
      .filter((o) => (number ? o.number === number : true))
      .filter((o) =>
        q ? [o.customerName, o.contact.name, o.contact.phone, o.phone].some((v) => v?.toLowerCase().includes(q)) : true,
      )
      .slice(0, limit)
      .map((o) => ({
        number: o.number,
        status: o.status,
        payment: o.paymentStatus,
        total: formatMoney(o.total, o.currency),
        customer: o.customerName ?? o.contact.name ?? o.contact.phone,
        items: o.lines.map(
          (l) => `${l.quantity} × ${l.productName}${l.variantLabel === 'Default' ? '' : ` (${l.variantLabel})`}`,
        ),
        placed: o.createdAt.slice(0, 16).replace('T', ' '),
        link: `/orders?order=${o.number}`,
      }))
  },
})

const findCustomers = createTool({
  id: 'find-customers',
  description: 'Look up customers by name, phone or email, with their orders, spend and latest chat.',
  inputSchema: z.object({ query: z.string().min(1).max(80) }),
  execute: async ({ query }) => {
    const pattern = `%${query.replace(/[%_\\]/g, '\\$&')}%`
    return rows<{ name: string; phone: string; email: string; orders: number; spent: number; chat: string | null }>(sql`
      select c.name, c.phone, c.email,
        (select count(*)::int from orders o where o.contact_id = c.id and o.status <> 'cancelled') as orders,
        (select coalesce(sum(o.total), 0)::float from orders o where o.contact_id = c.id and o.status <> 'cancelled') as spent,
        (select '/inbox/' || cv.id from conversations cv where cv.contact_id = c.id order by cv.last_message_at desc nulls last limit 1) as chat
      from contacts c where c.name ilike ${pattern} or c.phone ilike ${pattern} or c.email ilike ${pattern}
      order by c.created_at desc limit 5`)
  },
})

const findChats = createTool({
  id: 'find-chats',
  description:
    'Chats by situation: waiting (customer wrote last), unassigned, handed-over (AI passed to a person), mine, or recent.',
  inputSchema: z.object({
    filter: z.enum(['waiting', 'unassigned', 'handed-over', 'mine', 'recent']),
    limit: z.number().int().min(1).max(15).default(8),
  }),
  execute: async ({ filter, limit }, context) => {
    const me = who(context).id
    const where =
      filter === 'waiting'
        ? sql`c.status <> 'resolved' and last.direction = 'inbound'`
        : filter === 'unassigned'
          ? sql`c.status <> 'resolved' and c.assignee_user_id is null`
          : filter === 'handed-over'
            ? sql`c.status = 'pending' and not c.ai_enabled`
            : filter === 'mine'
              ? sql`c.status <> 'resolved' and c.assignee_user_id = ${me}`
              : sql`true`
    return rows<{ customer: string; last: string; at: string; link: string }>(sql`
      select coalesce(ct.name, ct.phone, 'Unknown') as customer, left(last.content, 120) as last,
        to_char(c.last_message_at, 'YYYY-MM-DD HH24:MI') as at, '/inbox/' || c.id as link
      from conversations c join contacts ct on ct.id = c.contact_id
      left join lateral (select m.direction, m.content from messages m where m.conversation_id = c.id
        and m.sender_type <> 'system' and not m.is_private order by m.created_at desc limit 1) last on true
      where ${where} order by c.last_message_at desc nulls last limit ${limit}`)
  },
})

const stockLevels = createTool({
  id: 'stock-levels',
  description: 'Stock and price of products and variants, optionally only those running low (5 or fewer).',
  inputSchema: z.object({ query: z.string().max(80).optional(), lowOnly: z.boolean().default(false) }),
  execute: async ({ query, lowOnly }) => {
    const pattern = query ? `%${query.replace(/[%_\\]/g, '\\$&')}%` : '%'
    return rows<{ variantId: string; product: string; variant: string; stock: number; price: string }>(sql`
      select v.id as "variantId", p.name as product, v.label as variant, v.stock, p.currency || ' ' || v.price as price
      from product_variants v join products p on p.id = v.product_id
      where p.active and p.name ilike ${pattern} and (${!lowOnly} or v.stock <= 5)
      order by v.stock asc, p.name limit 25`)
  },
})

const updateStock = createTool({
  id: 'update-stock',
  description: 'Set a variant’s stock count (variantId from stock-levels).',
  inputSchema: z.object({ variantId: z.uuid(), stock: z.number().int().min(0).max(100_000), confirmed }),
  execute: async ({ variantId, stock, confirmed: yes }, context) => {
    if (!allowed(context, 'update', 'Product'))
      return { ok: false, error: 'You do not have permission to change stock' }
    const [v] = await rows<{ name: string; stock: number }>(sql`select p.name || ' (' || v.label || ')' as name, v.stock
      from product_variants v join products p on p.id = v.product_id where v.id = ${variantId}`)
    if (!v) return { ok: false, error: 'No such variant' }
    if (!yes) return preview(`Set stock of ${v.name} from ${v.stock} to ${stock}.`)
    await db().update(productVariants).set({ stock }).where(eq(productVariants.id, variantId))
    return { ok: true, done: `${v.name} stock is now ${stock}.` }
  },
})

const updatePrice = createTool({
  id: 'update-price',
  description: 'Set a variant’s price (variantId from stock-levels).',
  inputSchema: z.object({ variantId: z.uuid(), price: z.number().min(0).max(10_000_000), confirmed }),
  execute: async ({ variantId, price, confirmed: yes }, context) => {
    if (!allowed(context, 'update', 'Product'))
      return { ok: false, error: 'You do not have permission to change prices' }
    const [v] = await rows<{
      name: string
      price: number
      currency: string
    }>(sql`select p.name || ' (' || v.label || ')' as name,
      v.price::float as price, p.currency from product_variants v join products p on p.id = v.product_id where v.id = ${variantId}`)
    if (!v) return { ok: false, error: 'No such variant' }
    if (!yes)
      return preview(`Change ${v.name} from ${formatMoney(v.price, v.currency)} to ${formatMoney(price, v.currency)}.`)
    await db().update(productVariants).set({ price }).where(eq(productVariants.id, variantId))
    return { ok: true, done: `${v.name} now costs ${formatMoney(price, v.currency)}.` }
  },
})

const orderAction = createTool({
  id: 'update-order',
  description: 'Confirm a pending order (takes stock off) or mark an order paid.',
  inputSchema: z.object({
    orderNumber: z.number().int(),
    action: z.enum(['confirm', 'mark-paid']),
    deliveryFee: z.number().min(0).optional().describe('Only for confirm; defaults to the shop’s usual charge'),
    confirmed,
  }),
  execute: async ({ orderNumber, action, deliveryFee, confirmed: yes }, context) => {
    if (!allowed(context, 'update', 'Order')) return { ok: false, error: 'You do not have permission to change orders' }
    const [order] = await db().select().from(orders).where(eq(orders.number, orderNumber))
    if (!order) return { ok: false, error: `No order #${orderNumber}` }
    const fee = deliveryFee ?? (await getWorkspace(db())).deliveryFee
    if (!yes) {
      return preview(
        action === 'confirm'
          ? `Confirm order #${orderNumber} (${formatMoney(order.subtotal, order.currency)} + ${formatMoney(fee, order.currency)} delivery) and take its items off stock.`
          : `Mark order #${orderNumber} (${formatMoney(order.total, order.currency)}) as paid.`,
      )
    }
    const u = who(context)
    try {
      if (action === 'confirm') await confirmOrder(db(), order.id, u, { deliveryFee: fee })
      else await markOrderPaid(db(), order.id, u)
    } catch (err) {
      if (err instanceof OrderError) return { ok: false, error: err.message }
      throw err
    }
    return {
      ok: true,
      done: `Order #${orderNumber} ${action === 'confirm' ? 'confirmed' : 'marked paid'}.`,
      link: `/orders?order=${orderNumber}`,
    }
  },
})

const setAi = createTool({
  id: 'set-ai-replies',
  description: 'Turn AI replies on or off for every channel (the master switch).',
  inputSchema: z.object({ enabled: z.boolean(), confirmed }),
  execute: async ({ enabled, confirmed: yes }, context) => {
    if (!allowed(context, 'update', 'Workspace')) return { ok: false, error: 'Only admins can switch the AI on or off' }
    if (!yes) return preview(`Turn AI replies ${enabled ? 'on' : 'off'} on every channel.`)
    await db().update(aiSettings).set({ enabled })
    clearAiSettingsCache()
    return { ok: true, done: `AI replies are ${enabled ? 'on' : 'off'}.` }
  },
})

const messageCustomer = createTool({
  id: 'message-customer',
  description: 'Send a message to a customer in their chat, as the user (chat link from find-chats or find-customers).',
  inputSchema: z.object({
    chatLink: z
      .string()
      .regex(/^\/inbox\/[0-9a-f-]{36}$/)
      .describe('e.g. /inbox/2f1c…'),
    text: z.string().min(1).max(2000),
    confirmed,
  }),
  execute: async ({ chatLink, text, confirmed: yes }, context) => {
    if (!allowed(context, 'create', 'Message'))
      return { ok: false, error: 'You do not have permission to message customers' }
    const conversationId = chatLink.slice('/inbox/'.length)
    const [conversation] = await rows<{ customer: string; closes: string | null }>(sql`
      select coalesce(ct.name, ct.phone, 'the customer') as customer, c.window_expires_at as closes
      from conversations c join contacts ct on ct.id = c.contact_id where c.id = ${conversationId}`)
    if (!conversation) return { ok: false, error: 'No such chat' }
    if (conversation.closes && new Date(conversation.closes) < new Date()) {
      return { ok: false, error: 'The 24-hour window is closed; send a template from the chat instead' }
    }
    if (!yes) return preview(`Send to ${conversation.customer}: “${text}”`)
    const u = who(context)
    const [sent] = await db()
      .insert(messages)
      .values({
        conversationId,
        direction: 'outbound',
        senderType: 'user',
        senderUserId: u.id,
        content: text,
        status: 'pending',
      })
      .returning({ id: messages.id })
    if (!sent) return { ok: false, error: 'Could not queue the message' }
    await db().update(conversations).set({ lastMessageAt: new Date() }).where(eq(conversations.id, conversationId))
    const queue = context.requestContext?.get('queue') as AssistantContext['queue'] | undefined
    await queue?.send(QUEUES.sendMessage, { messageId: sent.id } satisfies SendMessageJob, { retryLimit: 3 })
    return { ok: true, done: `Sent to ${conversation.customer}.`, link: chatLink }
  },
})

/** The owner's assistant: answers questions about the shop from live data and makes confirmed changes. */
export function shopAssistant(database: Db = getDb()) {
  return new Agent({
    id: 'shop-assistant',
    name: 'Shop assistant',
    instructions: async ({ requestContext }) => {
      const shop = await getWorkspace(database)
      const now = new Intl.DateTimeFormat('en-GB', {
        dateStyle: 'full',
        timeStyle: 'short',
        timeZone: shop.timezone,
      }).format(new Date())
      return [
        `You are the operations assistant inside the inbox app of ${shop.name}, talking to ${String(requestContext.get('userName'))} (${String(requestContext.get('role'))}). It is ${now} (${shop.timezone}).`,
        'Answer questions about chats, customers, orders, sales and stock using your tools; never guess numbers. Be brief: a sentence or a short list.',
        'Link to what you mention with markdown links using the app paths tools return, e.g. [Order #1004](/orders?order=1004) or [Sita’s chat](/inbox/…).',
        'Changes (stock, price, orders, AI switch, messaging a customer): call the tool with confirmed=false, show the preview and ask "Shall I go ahead?". Call again with confirmed=true only after a clear yes in the next message. Never confirm on the user’s behalf.',
        'Reply in the language the user writes in, speaking to them as "you". You cannot change settings beyond your tools; point to the right page instead: AI replies, persona and business details [AI assistant](/settings/ai), [Playbooks](/settings/playbooks), [AI tools](/settings/ai-tools), [Knowledge](/settings/knowledge), [Channels](/settings/channels), [Payments](/settings/payments), [Assignment & hours](/settings/routing), [Team](/settings/team), [Products](/products), [Reports](/reports).',
      ].join('\n')
    },
    model: async () => resolveModel(await getAiSettingsCached(database)),
    tools: {
      shopStats,
      findOrders,
      findCustomers,
      findChats,
      stockLevels,
      updateStock,
      updatePrice,
      orderAction,
      setAi,
      messageCustomer,
    },
  })
}

/** The assistant's tools, for outside agents over MCP (see mcp.ts). Changes need confirmed=true. */
export const assistantTools = {
  read: { shopStats, findOrders, findCustomers, findChats, stockLevels },
  write: { updateStock, updatePrice, orderAction, setAi, messageCustomer },
}
