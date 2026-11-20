import { zValidator } from '@hono/zod-validator'
import { ApprovalError, decideAsk } from '@omni/ai'
import {
  addAllowRule,
  aiSettings,
  and,
  approvals,
  contacts,
  conversations,
  type Db,
  desc,
  eq,
  getAiSettings,
  getSavedPermissions,
  inboxes,
  listAllowRules,
  messages,
  removeAllowRules,
  users,
} from '@omni/db'
import {
  type ApprovalDetail,
  type ApprovalItem,
  aiPermissionsBody,
  allowRuleBody,
  alwaysAllowKeyOf,
  approveBody,
  CHAT_ALLOW_MS,
  permissionModeBody,
} from '@omni/shared'
import { type Context, Hono } from 'hono'
import type { PgBoss } from 'pg-boss'
import { z } from 'zod'
import type { AuthEnv } from '../auth.ts'
import { can, forbidden } from '../authorize.ts'

const toItem = (a: typeof approvals.$inferSelect): ApprovalItem => ({
  id: a.id,
  kind: a.kind,
  conversationId: a.conversationId,
  summary: a.summary,
  text: a.text,
  photos: a.photos,
  status: a.status,
  hasTrace: Boolean(a.aiTraceId),
  createdAt: a.createdAt.toISOString(),
})

/** What the AI may do alone, and the drafts and actions waiting for a teammate's OK. */
export function approvalRoutes({ db, boss }: { db: Db; boss: PgBoss }) {
  const app = new Hono<AuthEnv>()

  app.get('/permissions', async (c) => c.json(await getSavedPermissions(db)))

  app.put('/permissions', can('update', 'Workspace'), zValidator('json', aiPermissionsBody), async (c) => {
    await getAiSettings(db)
    await db.update(aiSettings).set({ permissions: c.req.valid('json') })
    return c.json(await getSavedPermissions(db))
  })

  // One permission on its own: "Always allow" on a held item, and its Undo.
  app.put('/permissions/one', can('update', 'Workspace'), zValidator('json', permissionModeBody), async (c) => {
    const { key, mode } = c.req.valid('json')
    const current = await getSavedPermissions(db)
    await db.update(aiSettings).set({ permissions: { ...current, [key]: mode } })
    return c.json(await getSavedPermissions(db))
  })

  app.get('/', zValidator('query', z.object({ conversationId: z.uuid().optional() })), async (c) => {
    const { conversationId } = c.req.valid('query')
    const rows = await db
      .select()
      .from(approvals)
      .where(
        and(eq(approvals.status, 'pending'), conversationId ? eq(approvals.conversationId, conversationId) : undefined),
      )
      .orderBy(desc(approvals.createdAt))
      .limit(100)
    return c.json(rows.map(toItem))
  })

  // The owner's wider yeses still in force (before '/:id', which would take 'rules' as an id).
  app.get('/rules', async (c) => c.json(await listAllowRules(db)))

  // One held item for the phone's approve screen, including ones already decided ("Already sent by …").
  app.get('/:id', zValidator('param', z.object({ id: z.uuid() })), async (c) => {
    const [row] = await db
      .select({ a: approvals, contactName: contacts.name, channel: inboxes.channel, decidedBy: users.name })
      .from(approvals)
      .leftJoin(conversations, eq(conversations.id, approvals.conversationId))
      .leftJoin(contacts, eq(contacts.id, conversations.contactId))
      .leftJoin(inboxes, eq(inboxes.id, conversations.inboxId))
      .leftJoin(users, eq(users.id, approvals.decidedByUserId))
      .where(eq(approvals.id, c.req.valid('param').id))
    if (!row) return c.json({ error: 'Not found' }, 404)
    const chatId = row.a.conversationId
    const [last] = !chatId
      ? []
      : await db
          .select({ content: messages.content })
          .from(messages)
          .where(
            and(eq(messages.conversationId, chatId), eq(messages.direction, 'inbound'), eq(messages.isPrivate, false)),
          )
          .orderBy(desc(messages.createdAt))
          .limit(1)
    return c.json({
      ...toItem(row.a),
      contactName: row.contactName,
      channel: row.channel,
      lastMessage: last?.content ?? null,
      decidedBy: row.decidedBy,
    } satisfies ApprovalDetail)
  })

  const decide = (approve: boolean) => async (c: Context<AuthEnv>) => {
    if (!c.get('ability').can('update', 'Conversation')) return forbidden(c)
    // Approving can carry an edited draft; declining, a reason (a declined return tells the customer why).
    const body = approveBody.parse(await c.req.json().catch(() => ({})))
    try {
      const user = c.get('user')
      const done = await decideAsk(
        db,
        boss,
        c.req.param('id') ?? '',
        { id: user.id, name: user.name, role: user.role, money: c.get('ability').can('manage', 'Money') },
        { approve, text: body.text },
      )
      return c.json({ ok: true, done })
    } catch (err) {
      if (err instanceof ApprovalError) return c.json({ error: err.message }, 409)
      throw err
    }
  }
  app.post('/:id/approve', decide(true))
  // Approves it and lets the sales agent do this kind on its own for 30 days (a rule, shown on AI permissions, with
  // Undo). Never for money.
  app.post('/:id/always-allow', can('update', 'Workspace'), async (c) => {
    const [row] = await db
      .select({ kind: approvals.kind })
      .from(approvals)
      .where(eq(approvals.id, c.req.param('id')))
    const key = row && alwaysAllowKeyOf(row.kind)
    if (!key) return c.json({ error: 'This one always asks you' }, 400)
    const res = await decide(true)(c)
    if (!res.ok) return res
    const rule = await addAllowRule(db, {
      action: key,
      scope: 'agent',
      scopeId: 'sales',
      until: new Date(Date.now() + 30 * 24 * 60 * 60_000),
      userId: c.get('user').id,
    })
    const { done } = (await res.json()) as { done: string }
    return c.json({ ok: true, done, key, ruleId: rule.id })
  })

  // The owner's wider yeses: listed on AI permissions, added from a card's menu, removed any time.
  app.post('/rules', can('update', 'Workspace'), zValidator('json', allowRuleBody), async (c) => {
    const body = c.req.valid('json')
    const until = new Date(Date.now() + (body.scope === 'chat' ? CHAT_ALLOW_MS : (body.days ?? 30) * 24 * 60 * 60_000))
    try {
      return c.json(await addAllowRule(db, { ...body, until, userId: c.get('user').id }))
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Not allowed' }, 400)
    }
  })
  app.delete('/rules/:id', can('update', 'Workspace'), zValidator('param', z.object({ id: z.uuid() })), async (c) => {
    await removeAllowRules(db, [c.req.valid('param').id])
    return c.json({ ok: true })
  })
  app.post('/:id/reject', decide(false))

  return app
}
