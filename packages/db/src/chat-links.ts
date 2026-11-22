import { randomInt } from 'node:crypto'
import { and, desc, eq, isNull, sql } from 'drizzle-orm'
import type { Db } from './index.ts'
import { chatLinks, conversations, orders } from './schema.ts'

/** No 0/O or 1/I, so a ref read aloud or retyped still matches. */
const REF_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const REF_IN_TEXT = /\bref[\s:#-]*([A-Z0-9]{5})\b/i

export type ChatLinkRow = {
  id: string
  name: string
  ref: string
  message: string
  chats: number
  orders: number
  sales: number
  createdAt: string
}

/** The message a link opens with: the shop's words, then its ref in brackets. */
export const linkMessage = (message: string, ref: string) => `${message.trim()} (ref ${ref})`

/** The shop's chat links with what each brought: chats tagged, orders from them (not cancelled), and their sales. */
export async function listChatLinks(db: Db): Promise<ChatLinkRow[]> {
  // Written against "chat_links"."id" by name: inside a select list drizzle drops the table from column names.
  const rows = await db
    .select({
      link: chatLinks,
      chats: sql<number>`(select count(*)::int from ${conversations} c where c.chat_link_id = "chat_links"."id")`,
      orders: sql<number>`(select count(*)::int from ${orders} o where o.chat_link_id = "chat_links"."id" and o.status <> 'cancelled')`,
      sales: sql<number>`(select coalesce(sum(o.total), 0)::float from ${orders} o where o.chat_link_id = "chat_links"."id" and o.status <> 'cancelled')`,
    })
    .from(chatLinks)
    .orderBy(desc(chatLinks.createdAt))
  return rows.map(({ link, chats, orders: n, sales }) => ({
    id: link.id,
    name: link.name,
    ref: link.ref,
    message: link.message,
    chats,
    orders: n,
    sales,
    createdAt: link.createdAt.toISOString(),
  }))
}

export async function createChatLink(db: Db, input: { name: string; message: string }) {
  for (let tries = 0; tries < 8; tries++) {
    const ref = Array.from({ length: 5 }, () => REF_LETTERS[randomInt(REF_LETTERS.length)]).join('')
    const [made] = await db
      .insert(chatLinks)
      .values({ name: input.name.trim(), message: input.message.trim(), ref })
      .onConflictDoNothing()
      .returning()
    if (made) return made
  }
  throw new Error('Could not make a chat link')
}

export async function deleteChatLink(db: Db, id: string) {
  await db.delete(chatLinks).where(eq(chatLinks.id, id))
}

/**
 * A customer message that carries one of the shop's link refs tags its chat with that link: the last link a
 * customer came through is the one that counts.
 */
export async function tagChatFromLink(db: Db, conversationId: string, text: string) {
  const ref = REF_IN_TEXT.exec(text)?.[1]?.toUpperCase()
  if (!ref) return
  const [link] = await db.select({ id: chatLinks.id }).from(chatLinks).where(eq(chatLinks.ref, ref))
  if (!link) return
  await db.update(conversations).set({ chatLinkId: link.id }).where(eq(conversations.id, conversationId))
}

/** An order keeps the link its chat came from, once, when it's placed. */
export async function tagOrderFromChat(db: Db, orderId: string, conversationId: string | null) {
  if (!conversationId) return
  await db
    .update(orders)
    .set({ chatLinkId: sql`(select chat_link_id from ${conversations} where id = ${conversationId})` })
    .where(and(eq(orders.id, orderId), isNull(orders.chatLinkId)))
}
