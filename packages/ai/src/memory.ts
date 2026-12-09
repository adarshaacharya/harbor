import {
  and,
  conversations,
  type Db,
  desc,
  eq,
  fuseRanked,
  ilike,
  listOrders,
  MIN_SIMILARITY,
  messages,
  ne,
  pastChats,
  type QueryVector,
  sql,
  vectorLiteral,
} from '@harbor/db'
import { formatMoney } from '@harbor/shared'
import { HISTORY_LIMIT } from './history.ts'

const day = (date: Date | string | null) =>
  date
    ? new Date(date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
    : 'unknown date'

/**
 * What the AI knows about this customer beyond the profile: its summaries of their earlier chats, their
 * recent orders, and the start of this chat once it is longer than the AI reads word for word.
 */
export async function memoryForPrompt(
  db: Db,
  contactId: string,
  conversationId?: string,
  { currentChat = true }: { currentChat?: boolean } = {},
) {
  const parts: string[] = []
  if (conversationId && currentChat) {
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

/**
 * Messages from this customer's other chats that match the words, joined with ones close in meaning when the
 * query's embedding is given ("red dress" also finds "maroon kurta"). Best matches first.
 */
export async function searchPastChats(db: Db, contactId: string, query: string, except?: string, near?: QueryVector) {
  const scope = and(
    eq(conversations.contactId, contactId),
    except ? ne(conversations.id, except) : undefined,
    eq(messages.isPrivate, false),
    ne(messages.senderType, 'system'),
  )
  const columns = {
    id: messages.id,
    at: messages.createdAt,
    senderType: messages.senderType,
    content: messages.content,
  }
  const byWords = await db
    .select(columns)
    .from(messages)
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .where(and(scope, ilike(messages.content, `%${query.replace(/[%_\\]/g, (c) => `\\${c}`)}%`)))
    .orderBy(desc(messages.createdAt))
    .limit(8)
  let rows = byWords
  if (near) {
    const distance = sql`${messages.embedding} <=> ${vectorLiteral(near.values)}::vector`
    const byMeaning = await db
      .select(columns)
      .from(messages)
      .innerJoin(conversations, eq(conversations.id, messages.conversationId))
      .where(and(scope, eq(messages.embeddingModel, near.model), sql`1 - (${distance}) > ${MIN_SIMILARITY}`))
      .orderBy(distance)
      .limit(8)
    rows = fuseRanked([byMeaning, byWords], (r) => r.id, 8).map((r) => r.item)
  }
  return rows.map((r) => ({
    date: day(r.at),
    from: r.senderType === 'contact' ? 'customer' : 'shop',
    text: r.content.length > 240 ? `${r.content.slice(0, 240)}…` : r.content,
  }))
}
