import { zValidator } from '@hono/zod-validator'
import { contacts, conversations, type Db, desc, eq, inboxes, messages, sql } from '@omni/db'
import { type ConversationListItem, type MessageItem, QUEUES, type SendMessageJob, sendMessageBody } from '@omni/shared'
import { Hono } from 'hono'
import type { PgBoss } from 'pg-boss'
import { z } from 'zod'

export function apiRoutes({ db, boss }: { db: Db; boss: PgBoss }) {
  const app = new Hono()

  app.get('/conversations', async (c) => {
    const rows = await db
      .select({
        id: conversations.id,
        channel: inboxes.channel,
        status: conversations.status,
        aiEnabled: conversations.aiEnabled,
        lastMessageAt: conversations.lastMessageAt,
        contactId: contacts.id,
        contactName: contacts.name,
        contactPhone: contacts.phone,
        lastMessage: sql<string | null>`(
          select m.content from ${messages} m
          where m.conversation_id = ${conversations.id}
          order by m.created_at desc limit 1
        )`,
      })
      .from(conversations)
      .innerJoin(contacts, eq(contacts.id, conversations.contactId))
      .innerJoin(inboxes, eq(inboxes.id, conversations.inboxId))
      .orderBy(desc(conversations.lastMessageAt))
      .limit(100)

    const items: ConversationListItem[] = rows.map((r) => ({
      id: r.id,
      channel: r.channel,
      status: r.status,
      aiEnabled: r.aiEnabled,
      lastMessageAt: r.lastMessageAt?.toISOString() ?? null,
      contact: { id: r.contactId, name: r.contactName, phone: r.contactPhone },
      lastMessage: r.lastMessage,
    }))
    return c.json(items)
  })

  app.get('/conversations/:id/messages', async (c) => {
    const rows = await db
      .select()
      .from(messages)
      .where(eq(messages.conversationId, c.req.param('id')))
      .orderBy(messages.createdAt)
      .limit(500)

    const items: MessageItem[] = rows.map((m) => ({
      id: m.id,
      direction: m.direction,
      senderType: m.senderType,
      content: m.content,
      status: m.status,
      createdAt: m.createdAt.toISOString(),
    }))
    return c.json(items)
  })

  // A teammate replies: store as pending, then the worker sends it with retries.
  app.post('/conversations/:id/messages', zValidator('json', sendMessageBody), async (c) => {
    const conversationId = c.req.param('id')
    const { text } = c.req.valid('json')

    const [conversation] = await db
      .select({ id: conversations.id })
      .from(conversations)
      .where(eq(conversations.id, conversationId))
    if (!conversation) return c.json({ error: 'Conversation not found' }, 404)

    const [message] = await db
      .insert(messages)
      .values({ conversationId, direction: 'outbound', senderType: 'user', content: text, status: 'pending' })
      .returning({ id: messages.id })
    if (!message) return c.json({ error: 'Insert failed' }, 500)

    await db.update(conversations).set({ lastMessageAt: new Date() }).where(eq(conversations.id, conversationId))
    await boss.send(QUEUES.sendMessage, { messageId: message.id } satisfies SendMessageJob, { retryLimit: 3 })
    return c.json({ id: message.id }, 201)
  })

  // Turn the AI on or off for one conversation (handover / take back).
  app.post('/conversations/:id/ai', zValidator('json', z.object({ enabled: z.boolean() })), async (c) => {
    const { enabled } = c.req.valid('json')
    const [updated] = await db
      .update(conversations)
      .set({ aiEnabled: enabled, status: enabled ? 'open' : 'pending' })
      .where(eq(conversations.id, c.req.param('id')))
      .returning({ id: conversations.id })
    if (!updated) return c.json({ error: 'Conversation not found' }, 404)
    return c.json({ id: updated.id, aiEnabled: enabled })
  })

  return app
}
