import {
  DRAFT_ASKS,
  explainTrace,
  recordFeedback,
  replySource,
  suggestReply,
  summarizeChat,
  translateMessage,
} from '@harbor/ai'
import {
  agentStatus,
  and,
  artifactCards,
  CorrectionError,
  contacts,
  conversationReads,
  conversations,
  type Db,
  desc,
  eq,
  getAgent,
  getWorkspace,
  ilike,
  inArray,
  inboxes,
  isNull,
  isShopMember,
  labels,
  messages,
  messageTemplates,
  ne,
  notifyUsers,
  or,
  type SQL,
  saveCorrection,
  setChatLabels,
  shopRole,
  sql,
  users,
} from '@harbor/db'
import {
  AGENT_STATUSES,
  bulkConversationsBody,
  type ConversationCounts,
  type ConversationListItem,
  conversationFilters,
  conversationHandlerBody,
  correctionBody,
  type HandoverNote,
  idsQuery,
  type MessageItem,
  NEXT_PAGE_HEADER,
  noteForAiBody,
  pageQuery,
  renderTemplate,
  sendMessageBody,
  sendTemplateBody,
  type TeamMember,
  templateVariables,
  updateConversationBody,
} from '@harbor/shared'
import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import type { PgBoss } from 'pg-boss'
import { z } from 'zod'
import type { AuthEnv } from '../auth.ts'
import { forbidden } from '../authorize.ts'
import { messageAttachments, queueTeammateMessage } from '../outbound.ts'
import { modelError } from './ai.ts'

/** Chats per page of the inbox list, and messages per page of a chat, when the caller doesn't say. */
const CONVERSATION_PAGE = 100
const MESSAGE_PAGE = 200

const DRAFT_ASK_IDS = Object.keys(DRAFT_ASKS) as [keyof typeof DRAFT_ASKS]

const escapeLike = (value: string) => value.replace(/[%_\\]/g, '\\$&')

export function apiRoutes({ db, boss }: { db: Db; boss: PgBoss }) {
  const app = new Hono<AuthEnv>()

  /** Customer messages this teammate has not seen yet in a conversation. */
  const unreadFor = (userId: string) => sql<number>`(
    select count(*)::int from ${messages} m
    where m.conversation_id = ${conversations.id} and m.direction = 'inbound'
      and m.created_at > coalesce(
        (select r.last_read_at from ${conversationReads} r
         where r.conversation_id = ${conversations.id} and r.user_id = ${userId}),
        'epoch'::timestamptz)
  )`

  /** Activity lines in the thread ("Resolved by Sam"). Customers and the AI never see them. */
  const addNotes = async (conversationId: string, notes: string[]) => {
    if (notes.length === 0) return
    await db.insert(messages).values(
      notes.map((content) => ({
        conversationId,
        direction: 'outbound' as const,
        senderType: 'system' as const,
        content,
        status: 'sent' as const,
      })),
    )
  }

  /** The chat's latest quality check that flagged it and nobody has looked at yet, selecting `what`. */
  const openReview = (what: SQL) => sql`select ${what} from chat_reviews r
    where r.conversation_id = ${conversations.id} and r.flagged and r.verdict is null
    order by r.created_at desc limit 1`

  /** The inbox list query; `ids` narrows it to those conversations (the thread header, live refreshes). */
  async function listConversations(
    userId: string,
    f: z.output<typeof conversationFilters>,
    ids?: string[],
    page: z.output<typeof pageQuery> = {},
  ) {
    // Newest message first; chats with none yet sort by when they started. The id breaks ties so pages never overlap.
    const recency = sql`coalesce(${conversations.lastMessageAt}, ${conversations.createdAt})`
    const filters: (SQL | undefined)[] = [
      ids ? inArray(conversations.id, ids) : undefined,
      page.before
        ? sql`(${recency}, ${conversations.id}) < (select coalesce(c.last_message_at, c.created_at), c.id
            from conversations c where c.id = ${page.before})`
        : undefined,
      f.status === 'active'
        ? and(
            inArray(conversations.status, ['open', 'pending']),
            sql`(${conversations.snoozedUntil} is null or ${conversations.snoozedUntil} <= now())`,
          )
        : undefined,
      f.status === 'snoozed' ? sql`${conversations.snoozedUntil} > now()` : undefined,
      f.status === 'resolved' ? eq(conversations.status, 'resolved') : undefined,
      f.view === 'mine' ? eq(conversations.assigneeUserId, userId) : undefined,
      f.view === 'unassigned' ? isNull(conversations.assigneeUserId) : undefined,
      f.channel ? eq(inboxes.channel, f.channel) : undefined,
      f.label ? sql`${f.label} = any(${contacts.labels})` : undefined,
      f.handler ? eq(conversations.aiEnabled, f.handler === 'ai') : undefined,
      f.review ? sql`exists (${openReview(sql`1`)})` : undefined,
    ]
    if (f.q) {
      const pattern = `%${escapeLike(f.q)}%`
      filters.push(
        or(
          ilike(contacts.name, pattern),
          ilike(contacts.phone, pattern),
          sql`exists (select 1 from ${messages} m where m.conversation_id = ${conversations.id} and m.content ilike ${pattern})`,
        ),
      )
    }

    // The preview skips private notes and activity lines so the list shows what the customer saw.
    const lastVisible = (column: 'content' | 'sender_type' | "attachments->0->>'type'") =>
      sql.raw(`(select m.${column} from messages m where m.conversation_id = conversations.id
        and not m.is_private and m.sender_type <> 'system' order by m.created_at desc limit 1)`)

    const rows = await db
      .select({
        id: conversations.id,
        channel: inboxes.channel,
        status: conversations.status,
        aiEnabled: conversations.aiEnabled,
        agentKey: conversations.agentKey,
        adReferral: conversations.adReferral,
        aiPausedUntil: conversations.aiPausedUntil,
        snoozedUntil: conversations.snoozedUntil,
        buying: conversations.buying,
        lastMessageAt: conversations.lastMessageAt,
        windowExpiresAt: conversations.windowExpiresAt,
        labels: contacts.labels,
        contactId: contacts.id,
        contactName: contacts.name,
        contactPhone: contacts.phone,
        assigneeId: users.id,
        assigneeName: users.name,
        lastMessage: sql<string | null>`${lastVisible('content')}`,
        lastMessageSender: sql<ConversationListItem['lastMessageSender']>`${lastVisible('sender_type')}`,
        lastMessageAttachment: sql<string | null>`${lastVisible("attachments->0->>'type'")}`,
        unreadCount: unreadFor(userId),
        review: sql<ConversationListItem['review']>`(${openReview(
          sql`json_build_object('id', r.id, 'score', r.score, 'summary', r.summary)`,
        )})`,
      })
      .from(conversations)
      .innerJoin(contacts, eq(contacts.id, conversations.contactId))
      .innerJoin(inboxes, eq(inboxes.id, conversations.inboxId))
      .leftJoin(users, eq(users.id, conversations.assigneeUserId))
      .where(and(...filters))
      .orderBy(desc(recency), desc(conversations.id))
      .limit(page.limit ?? CONVERSATION_PAGE)

    const items: ConversationListItem[] = rows.map((r) => ({
      id: r.id,
      channel: r.channel,
      status: r.status,
      aiEnabled: r.aiEnabled,
      agentKey: r.agentKey,
      adReferral: r.adReferral ?? null,
      aiPausedUntil: r.aiPausedUntil && r.aiPausedUntil > new Date() ? r.aiPausedUntil.toISOString() : null,
      snoozedUntil: r.snoozedUntil && r.snoozedUntil > new Date() ? r.snoozedUntil.toISOString() : null,
      lastMessageAt: r.lastMessageAt?.toISOString() ?? null,
      contact: { id: r.contactId, name: r.contactName, phone: r.contactPhone },
      lastMessage: r.lastMessage,
      lastMessageSender: r.lastMessageSender,
      lastMessageAttachment: r.lastMessageAttachment,
      windowExpiresAt: r.windowExpiresAt?.toISOString() ?? null,
      assignee: r.assigneeId ? { id: r.assigneeId, name: r.assigneeName ?? '' } : null,
      labels: r.labels,
      unreadCount: r.unreadCount,
      review: r.review,
      buying: r.buying,
    }))
    return items
  }

  const listQuery = conversationFilters.extend(pageQuery.shape).extend(idsQuery.shape)
  app.get('/conversations', zValidator('query', listQuery), async (c) => {
    const { before, limit = CONVERSATION_PAGE, ids, ...filters } = c.req.valid('query')
    // Chosen chats come back whole, unpaged; those that no longer match the filters are left out.
    if (ids) return c.json(await listConversations(c.get('user').id, filters, ids))
    const items = await listConversations(c.get('user').id, filters, undefined, { before, limit })
    if (items.length === limit) c.header(NEXT_PAGE_HEADER, items.at(-1)?.id)
    return c.json(items)
  })

  // Tab counts for the inbox views, within a status filter.
  app.get(
    '/conversations/counts',
    zValidator('query', z.object({ status: conversationFilters.shape.status })),
    async (c) => {
      const { status } = c.req.valid('query')
      const userId = c.get('user').id
      const [row] = await db
        .select({
          needsYou: sql<number>`(count(*) filter (where not ${conversations.aiEnabled}))::int`,
          mine: sql<number>`(count(*) filter (where ${conversations.assigneeUserId} = ${userId}))::int`,
          unassigned: sql<number>`(count(*) filter (where ${conversations.assigneeUserId} is null))::int`,
          all: sql<number>`count(*)::int`,
          unread: sql<number>`(count(*) filter (where ${unreadFor(userId)} > 0))::int`,
        })
        .from(conversations)
        .where(
          status === 'active'
            ? inArray(conversations.status, ['open', 'pending'])
            : status === 'resolved'
              ? eq(conversations.status, 'resolved')
              : undefined,
        )
      const [flagged] = await db
        .select({ needsLook: sql<number>`count(*)::int` })
        .from(conversations)
        .where(sql`exists (${openReview(sql`1`)})`)
      return c.json({
        ...(row ?? { needsYou: 0, mine: 0, unassigned: 0, all: 0, unread: 0 }),
        needsLook: flagged?.needsLook ?? 0,
      } satisfies ConversationCounts)
    },
  )

  app.get('/conversations/:id', async (c) => {
    const [item] = await listConversations(c.get('user').id, conversationFilters.parse({ status: 'all' }), [
      c.req.param('id'),
    ])
    if (!item) return c.json({ error: 'Conversation not found' }, 404)
    return c.json(item)
  })

  // The newest messages first come back as one page, oldest to newest; `before` loads the page above it, and `ids`
  // just those messages (a live refresh).
  app.get('/conversations/:id/messages', zValidator('query', pageQuery.extend(idsQuery.shape)), async (c) => {
    const { before, ids, limit = ids ? ids.length : MESSAGE_PAGE } = c.req.valid('query')
    const newestFirst = await db
      .select({ message: messages, senderName: users.name })
      .from(messages)
      .leftJoin(users, eq(users.id, messages.senderUserId))
      .where(
        and(
          eq(messages.conversationId, c.req.param('id')),
          ids ? inArray(messages.id, ids) : undefined,
          before
            ? sql`(${messages.createdAt}, ${messages.id}) < (select m.created_at, m.id from messages m where m.id = ${before})`
            : undefined,
        ),
      )
      .orderBy(desc(messages.createdAt), desc(messages.id))
      .limit(limit)
    if (!ids && newestFirst.length === limit) c.header(NEXT_PAGE_HEADER, newestFirst.at(-1)?.message.id)
    const rows = newestFirst.reverse()

    const runIds = [...new Set(rows.flatMap((r) => (r.message.artifactRunId ? [r.message.artifactRunId] : [])))]
    const cards = await artifactCards(db, runIds)
    // On channels that can't draw a card, each step of an artifact goes out as its own message: the card shows
    // once, on the message that opened it, as it stands now, and the empty step messages after it are left out.
    // Which message opened a run is looked up across the whole chat, so it holds whichever page it falls on.
    const openers = new Set(
      runIds.length === 0
        ? []
        : (
            await db
              .selectDistinctOn([messages.artifactRunId], { id: messages.id })
              .from(messages)
              .where(and(eq(messages.conversationId, c.req.param('id')), inArray(messages.artifactRunId, runIds)))
              .orderBy(messages.artifactRunId, messages.createdAt, messages.id)
          ).map((r) => r.id),
    )
    const shown = rows.filter(
      ({ message: m }) => !m.artifactRunId || openers.has(m.id) || Boolean(m.content) || m.attachments.length > 0,
    )
    const items: MessageItem[] = shown.map(({ message: m, senderName }) => ({
      id: m.id,
      direction: m.direction,
      senderType: m.senderType,
      sender: m.senderUserId ? { id: m.senderUserId, name: senderName ?? 'Former teammate' } : null,
      agentKey: m.agentKey,
      content: m.content,
      attachments: m.attachments,
      template: m.template,
      subject: m.email?.subject ?? null,
      explainable: Boolean(m.aiTraceId),
      translation: m.translation,
      artifact: m.artifactRunId && openers.has(m.id) ? (cards.get(m.artifactRunId) ?? null) : null,
      status: m.status,
      isPrivate: m.isPrivate,
      forAi: m.forAi,
      mentions: m.mentions,
      createdAt: m.createdAt.toISOString(),
    }))
    return c.json(items)
  })

  // A customer's message in English for the team; translated once, then kept.
  app.post('/messages/:id/translate', async (c) => {
    const [m] = await db
      .select()
      .from(messages)
      .where(eq(messages.id, c.req.param('id')))
    if (!m || m.direction !== 'inbound' || !m.content.trim()) return c.json({ error: 'Nothing to translate' }, 400)
    if (m.translation) return c.json({ text: m.translation })
    try {
      const text = await translateMessage(m.content)
      await db.update(messages).set({ translation: text }).where(eq(messages.id, m.id))
      return c.json({ text })
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Couldn’t translate it' }, 502)
    }
  })

  // A teammate's better answer to an AI reply: added to the shop's knowledge, noted in the chat, kept as feedback.
  app.post('/messages/:id/correction', zValidator('json', correctionBody), async (c) => {
    if (!c.get('ability').can('update', 'Workspace')) return forbidden(c)
    const { text } = c.req.valid('json')
    try {
      const saved = await saveCorrection(db, { messageId: c.req.param('id'), text, userId: c.get('user').id })
      await recordFeedback({ traceId: saved.traceId, type: 'correction', value: 0, comment: text })
      return c.json({ knowledgeId: saved.knowledgeId }, 201)
    } catch (err) {
      if (err instanceof CorrectionError) return c.json({ error: err.message }, 400)
      throw err
    }
  })

  // A teammate replies (queued and sent by the worker) or writes a private note (stored only).
  app.post('/conversations/:id/messages', zValidator('json', sendMessageBody), async (c) => {
    const conversationId = c.req.param('id')
    const { text, images, files, private: isPrivate, mentions = [], forAi = false } = c.req.valid('json')
    const user = c.get('user')
    if (!c.get('ability').can('create', 'Message')) return forbidden(c)

    const [conversation] = await db
      .select({ id: conversations.id })
      .from(conversations)
      .where(eq(conversations.id, conversationId))
    if (!conversation) return c.json({ error: 'Conversation not found' }, 404)

    if (isPrivate) {
      const known = mentions.length
        ? (
            await db
              .select({ id: users.id })
              .from(users)
              .where(and(inArray(users.id, mentions), isShopMember()))
          ).map((u) => u.id)
        : []
      const [note] = await db
        .insert(messages)
        .values({
          conversationId,
          direction: 'outbound',
          senderType: 'user',
          senderUserId: user.id,
          content: text,
          attachments: messageAttachments(images, files),
          status: 'sent',
          isPrivate: true,
          forAi,
          mentions: known,
        })
        .returning({ id: messages.id })
      await notifyUsers(db, known, {
        kind: 'mention',
        conversationId,
        actorType: 'user',
        actorUserId: user.id,
        body: text,
      })
      return c.json({ id: note?.id }, 201)
    }

    const message = await queueTeammateMessage({ db, boss }, conversationId, text, user.id, { images, files })
    return c.json({ id: message.id }, 201)
  })

  // A teammate's note: the AI follows it too, or stops.
  app.patch('/conversations/:id/notes/:noteId', zValidator('json', noteForAiBody), async (c) => {
    if (!c.get('ability').can('create', 'Message')) return forbidden(c)
    const [note] = await db
      .update(messages)
      .set({ forAi: c.req.valid('json').forAi })
      .where(
        and(
          eq(messages.id, c.req.param('noteId')),
          eq(messages.conversationId, c.req.param('id')),
          eq(messages.isPrivate, true),
          eq(messages.senderType, 'user'),
        ),
      )
      .returning({ id: messages.id })
    if (!note) return c.json({ error: 'Note not found' }, 404)
    return c.json({ ok: true })
  })

  // A WhatsApp template, the only thing Meta delivers after the 24-hour window.
  app.post('/conversations/:id/template', zValidator('json', sendTemplateBody), async (c) => {
    const conversationId = c.req.param('id')
    const { templateId, header, body } = c.req.valid('json')
    if (!c.get('ability').can('create', 'Message')) return forbidden(c)

    const [row] = await db
      .select({ channel: inboxes.channel })
      .from(conversations)
      .innerJoin(inboxes, eq(inboxes.id, conversations.inboxId))
      .where(eq(conversations.id, conversationId))
    if (!row) return c.json({ error: 'Conversation not found' }, 404)
    if (row.channel !== 'whatsapp') return c.json({ error: 'Templates are for WhatsApp chats' }, 400)

    const [template] = await db.select().from(messageTemplates).where(eq(messageTemplates.id, templateId))
    if (!template) return c.json({ error: 'Template not found' }, 404)
    if (template.status !== 'APPROVED') return c.json({ error: 'WhatsApp has not approved this template yet' }, 400)

    const part = (type: string) => template.components.find((p) => p.type === type)
    const headerVars = part('HEADER')?.format === 'TEXT' ? templateVariables(part('HEADER')?.text) : 0
    if (header.length !== headerVars || body.length !== templateVariables(part('BODY')?.text)) {
      return c.json({ error: 'Fill in every variable in the template' }, 400)
    }

    const params = { header, body }
    const message = await queueTeammateMessage(
      { db, boss },
      conversationId,
      renderTemplate(template.components, params),
      c.get('user').id,
      { template: { name: template.name, language: template.language, params } },
    )
    return c.json({ id: message.id }, 201)
  })

  // The AI's note on the chat's latest handover, while the chat is still with a person and nobody has replied since.
  app.get('/conversations/:id/handover-note', async (c) => {
    const id = c.req.param('id')
    const { rows } = await db.execute<{ reason: string | null; note: HandoverNote | null }>(sql`
      select a.data->>'reason' as reason, a.data->'note' as note from ai_activity a
      join conversations c on c.id = a.conversation_id
      where a.conversation_id = ${id} and a.kind = 'handed_over' and not c.ai_enabled
        and not exists (select 1 from messages m where m.conversation_id = a.conversation_id
          and m.sender_type = 'user' and m.direction = 'outbound' and not m.is_private and m.created_at > a.created_at)
      order by a.created_at desc limit 1`)
    return c.json(rows[0] ?? null)
  })

  // Status, assignee and labels. Each change leaves an activity line in the thread.
  // Many chats at once from the inbox list: close them (the AI picks each up again when the customer writes) or
  // mark them read for you.
  app.post('/conversations/bulk', zValidator('json', bulkConversationsBody), async (c) => {
    const { ids, action } = c.req.valid('json')
    const user = c.get('user')
    if (action === 'read') {
      const now = new Date()
      await db
        .insert(conversationReads)
        .values(ids.map((conversationId) => ({ conversationId, userId: user.id, lastReadAt: now })))
        .onConflictDoUpdate({
          target: [conversationReads.conversationId, conversationReads.userId],
          set: { lastReadAt: now },
        })
      return c.json({ done: ids.length })
    }
    if (!c.get('ability').can('update', 'Conversation')) return forbidden(c)
    const closed = await db
      .update(conversations)
      .set({ status: 'resolved', resolvedAt: new Date(), aiEnabled: true, snoozedUntil: null })
      .where(and(inArray(conversations.id, ids), ne(conversations.status, 'resolved')))
      .returning({ id: conversations.id })
    for (const chat of closed) await addNotes(chat.id, [`Resolved by ${user.name}`])
    return c.json({ done: closed.length })
  })

  app.patch('/conversations/:id', zValidator('json', updateConversationBody), async (c) => {
    const id = c.req.param('id')
    const body = c.req.valid('json')
    const user = c.get('user')
    const ability = c.get('ability')
    if (!ability.can('update', 'Conversation')) return forbidden(c)
    if (body.assigneeUserId !== undefined && !ability.can('assign', 'Conversation')) return forbidden(c)

    const [current] = await db.select().from(conversations).where(eq(conversations.id, id))
    if (!current) return c.json({ error: 'Conversation not found' }, 404)

    const set: Partial<typeof conversations.$inferInsert> = {}
    const notes: string[] = []

    if (body.resumeAi && current.aiPausedUntil) set.aiPausedUntil = null
    if (body.snoozeUntil !== undefined) {
      set.snoozedUntil = body.snoozeUntil ? new Date(body.snoozeUntil) : null
      const { timezone } = await getWorkspace(db)
      const until = body.snoozeUntil
        ? new Intl.DateTimeFormat('en-GB', {
            timeZone: timezone,
            weekday: 'short',
            day: 'numeric',
            month: 'short',
            hour: '2-digit',
            minute: '2-digit',
            hourCycle: 'h23',
          }).format(new Date(body.snoozeUntil))
        : null
      notes.push(until ? `Snoozed by ${user.name} until ${until}` : `Brought back by ${user.name}`)
    }

    if (body.status && body.status !== current.status) {
      set.status = body.status
      if (body.status === 'resolved') {
        // Next time the customer writes, the AI picks the conversation up again.
        set.resolvedAt = new Date()
        set.aiEnabled = true
        notes.push(`Resolved by ${user.name}`)
      } else if (current.status === 'resolved') {
        set.resolvedAt = null
        notes.push(`Reopened by ${user.name}`)
      }
    }

    if (body.assigneeUserId !== undefined && body.assigneeUserId !== current.assigneeUserId) {
      if (body.assigneeUserId === null) {
        notes.push(`Unassigned by ${user.name}`)
      } else {
        const [assignee] = await db
          .select({ id: users.id, name: users.name })
          .from(users)
          .where(and(eq(users.id, body.assigneeUserId), isShopMember()))
        if (!assignee) return c.json({ error: 'Teammate not found' }, 400)
        notes.push(
          assignee.id === user.id
            ? `${user.name} took the conversation`
            : `Assigned to ${assignee.name} by ${user.name}`,
        )
      }
      set.assigneeUserId = body.assigneeUserId
    }

    if (body.labels) {
      const names = [...new Set(body.labels)]
      if (names.length)
        await db
          .insert(labels)
          .values(names.map((name) => ({ name })))
          .onConflictDoNothing()
      await setChatLabels(db, id, names)
    }

    if (Object.keys(set).length) await db.update(conversations).set(set).where(eq(conversations.id, id))
    await addNotes(id, notes)
    if (set.assigneeUserId) {
      await notifyUsers(db, [set.assigneeUserId], {
        kind: 'assigned',
        conversationId: id,
        actorType: 'user',
        actorUserId: user.id,
      })
    }
    return c.json({ id })
  })

  // Take over from the AI (assigns to you if nobody has it) or hand back.
  app.post('/conversations/:id/ai', zValidator('json', z.object({ enabled: z.boolean() })), async (c) => {
    const { enabled } = c.req.valid('json')
    const user = c.get('user')
    if (!c.get('ability').can('update', 'Conversation')) return forbidden(c)
    const id = c.req.param('id')
    const [current] = await db.select().from(conversations).where(eq(conversations.id, id))
    if (!current) return c.json({ error: 'Conversation not found' }, 404)
    if (current.aiEnabled === enabled) return c.json({ id, aiEnabled: enabled })

    await db
      .update(conversations)
      .set({
        aiEnabled: enabled,
        status: enabled ? 'open' : 'pending',
        ...(!enabled && !current.assigneeUserId && { assigneeUserId: user.id }),
      })
      .where(eq(conversations.id, id))
    await addNotes(id, [
      enabled ? `${user.name} handed the conversation back to the AI` : `${user.name} took over from the AI`,
    ])
    return c.json({ id, aiEnabled: enabled })
  })

  /**
   * Who handles a chat, in one step: the sales agent (the AI replies; whoever is assigned stays as the backup who
   * gets it if the AI hands over), a teammate (the AI stops and they have it), or nobody (it waits in Needs you).
   */
  app.post('/conversations/:id/handler', zValidator('json', conversationHandlerBody), async (c) => {
    const body = c.req.valid('json')
    const user = c.get('user')
    const ability = c.get('ability')
    if (!ability.can('update', 'Conversation')) return forbidden(c)
    const id = c.req.param('id')
    const [current] = await db.select().from(conversations).where(eq(conversations.id, id))
    if (!current) return c.json({ error: 'Conversation not found' }, 404)
    const agentName = (await getAgent(db, 'sales')).name

    if (body.handler === 'agent') {
      if (current.aiEnabled) return c.json({ id })
      await db.update(conversations).set({ aiEnabled: true, status: 'open' }).where(eq(conversations.id, id))
      await addNotes(id, [`${user.name} handed the conversation to the ${agentName.toLowerCase()}`])
      return c.json({ id })
    }

    if (!ability.can('assign', 'Conversation') && body.userId !== user.id) return forbidden(c)
    let assignee: { id: string; name: string } | undefined
    if (body.userId) {
      ;[assignee] = await db
        .select({ id: users.id, name: users.name })
        .from(users)
        .where(and(eq(users.id, body.userId), isShopMember()))
      if (!assignee) return c.json({ error: 'Teammate not found' }, 400)
    }
    if (!current.aiEnabled && current.assigneeUserId === (assignee?.id ?? null)) return c.json({ id })
    await db
      .update(conversations)
      .set({ aiEnabled: false, status: 'pending', assigneeUserId: assignee?.id ?? null })
      .where(eq(conversations.id, id))
    const from = current.aiEnabled ? ` from the ${agentName.toLowerCase()}` : ''
    await addNotes(id, [
      !assignee
        ? `${user.name} left it for the team${from}`
        : assignee.id === user.id
          ? `${user.name} took the conversation${from}`
          : `${user.name} handed the conversation to ${assignee.name}${from}`,
    ])
    if (assignee && assignee.id !== user.id) {
      await notifyUsers(db, [assignee.id], {
        kind: 'assigned',
        conversationId: id,
        actorType: 'user',
        actorUserId: user.id,
      })
    }
    return c.json({ id })
  })

  // Mark a conversation read up to now for the signed-in teammate.
  app.post('/conversations/:id/read', async (c) => {
    const conversationId = c.req.param('id')
    const userId = c.get('user').id
    await db
      .insert(conversationReads)
      .values({ conversationId, userId, lastReadAt: new Date() })
      .onConflictDoUpdate({
        target: [conversationReads.conversationId, conversationReads.userId],
        set: { lastReadAt: new Date() },
      })
    return c.body(null, 204)
  })

  // Teammates, for assignment and @mentions. Disabled accounts are left out.
  // Copilot: a three-line summary saved as a private AI note in the thread.
  app.post('/conversations/:id/summary', async (c) => {
    const conversationId = c.req.param('id')
    try {
      const summary = await summarizeChat(db, conversationId)
      if (!summary) return c.json({ error: 'Nothing to summarise yet' }, 400)
      await db.insert(messages).values({
        conversationId,
        direction: 'outbound',
        senderType: 'ai',
        content: `Summary\n${summary}`,
        isPrivate: true,
        status: 'sent',
      })
      return c.json({ summary })
    } catch (err) {
      return c.json({ error: modelError(err) }, 502)
    }
  })

  // Copilot: the reply the AI would send, put in the teammate's composer to edit.
  app.post(
    '/conversations/:id/suggest',
    zValidator('query', z.object({ ask: z.enum(DRAFT_ASK_IDS).optional() })),
    async (c) => {
      const [row] = await db
        .select({ contactId: conversations.contactId, channel: inboxes.channel })
        .from(conversations)
        .innerJoin(inboxes, eq(inboxes.id, conversations.inboxId))
        .where(eq(conversations.id, c.req.param('id')))
      if (!row) return c.json({ error: 'Conversation not found' }, 404)
      try {
        return c.json({
          text: await suggestReply(c.req.param('id'), row.contactId, row.channel, db, c.req.valid('query').ask),
        })
      } catch (err) {
        return c.json({ error: modelError(err) }, 502)
      }
    },
  )

  // "Why?": what the AI read, thought and did for one of its replies.
  app.get('/messages/:id/explain', async (c) => {
    const [message] = await db
      .select({ traceId: messages.aiTraceId })
      .from(messages)
      .where(eq(messages.id, c.req.param('id')))
    if (!message?.traceId) return c.json({ error: 'No AI trace for this message' }, 404)
    const explained = await explainTrace(message.traceId)
    if (!explained) return c.json({ error: 'The trace is no longer available' }, 404)
    // Where it came from: agent, skill, the step it followed, hand-over reason, cost.
    const source = await replySource(db, c.req.param('id'), explained).catch(() => undefined)
    return c.json({ ...explained, source })
  })

  app.get('/users', async (c) => {
    const rows = await db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        image: users.image,
        role: shopRole(),
        status: agentStatus.status,
      })
      .from(users)
      .leftJoin(agentStatus, eq(agentStatus.userId, users.id))
      .where(and(or(isNull(users.banned), eq(users.banned, false)), isShopMember()))
      .orderBy(users.name)
    return c.json(rows.map((u): TeamMember => ({ ...u, role: u.role ?? 'agent', status: u.status ?? 'online' })))
  })

  // Each teammate sets their own availability; away teammates get no auto-assigned chats.
  app.put('/me/status', zValidator('json', z.object({ status: z.enum(AGENT_STATUSES) })), async (c) => {
    const { status } = c.req.valid('json')
    await db
      .insert(agentStatus)
      .values({ userId: c.get('user').id, status })
      .onConflictDoUpdate({ target: [agentStatus.shopId, agentStatus.userId], set: { status, updatedAt: new Date() } })
    return c.json({ status })
  })

  return app
}
