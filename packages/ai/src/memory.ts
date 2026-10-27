import { and, conversations, type Db, desc, eq, ilike, listOrders, messages, ne, pastChats, sql } from '@omni/db'
import { formatMoney } from '@omni/shared'
import { HISTORY_LIMIT } from './history.ts'

const day = (date: Date | string | null) =>
  date
    ? new Date(date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
    : 'unknown date'

/**
 * What the AI knows about this customer beyond the profile: its summaries of their earlier chats, their
 * recent orders, and the start of this chat once it is longer than the AI reads word for word.
 */
export async function memoryForPrompt(db: Db, contactId: string, conversationId?: string) {
  const parts: string[] = []
  if (conversationId) {
    const [chat] = await db
      .select({
        summary: conversations.summary,
        count: sql<number>`(select count(*)::int from ${messages} where ${messages.conversationId} = ${conversations.id} and ${messages.isPrivate} = false and ${messages.senderType} <> 'system')`,
      })
      .from(conversations)
      .where(eq(conversations.id, conversationId))
    if (chat?.summary && chat.count > HISTORY_LIMIT) {
      parts.push(`Earlier in this chat (older messages, summarised):\n${chat.summary}`)
    }
  }
  const earlier = (await pastChats(db, contactId, { except: conversationId, limit: 3 })).filter((c) => c.summary)
  if (earlier.length) {
    parts.push(
      `Earlier chats with this customer (newest first):\n${earlier.map((c) => `- ${day(c.lastMessageAt)}, ${c.channel}: ${c.summary.replace(/\s*\n\s*/g, ' ')}`).join('\n')}`,
    )
  }
  const orders = await listOrders(db, { contactId, limit: 3 })
  if (orders.length) {
    parts.push(
      `Their recent orders (newest first):\n${orders
        .map((o) => {
          const items = o.lines.map(
            (l) => `${l.quantity}× ${l.productName}${l.variantLabel ? ` (${l.variantLabel})` : ''}`,
          )
          return `- #${o.number}, ${day(o.createdAt)}: ${items.join(', ')}; ${formatMoney(o.total, o.currency)}; ${o.status}, ${o.paymentStatus}`
        })
        .join('\n')}`,
    )
  }
  return parts.join('\n\n')
}

/** Lines from this customer's other chats that mention the words, newest first. */
export async function searchPastChats(db: Db, contactId: string, query: string, except?: string) {
  const rows = await db
    .select({ at: messages.createdAt, senderType: messages.senderType, content: messages.content })
    .from(messages)
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .where(
      and(
        eq(conversations.contactId, contactId),
        except ? ne(conversations.id, except) : undefined,
        eq(messages.isPrivate, false),
        ne(messages.senderType, 'system'),
        ilike(messages.content, `%${query.replace(/[%_\\]/g, (c) => `\\${c}`)}%`),
      ),
    )
    .orderBy(desc(messages.createdAt))
    .limit(8)
  return rows.map((r) => ({
    date: day(r.at),
    from: r.senderType === 'contact' ? 'customer' : 'shop',
    text: r.content.length > 240 ? `${r.content.slice(0, 240)}…` : r.content,
  }))
}
