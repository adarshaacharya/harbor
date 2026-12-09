import { ApprovalError, decideAsk } from '@harbor/ai'
import {
  aiSettings,
  allowFromAsk,
  allowOptionsOf,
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
  toApprovalItem,
  users,
  withRequesters,
} from '@harbor/db'
import { type ApprovalDetail, aiPermissionsBody, allowChoice, approveBody, permissionModeBody } from '@harbor/shared'
import { zValidator } from '@hono/zod-validator'
import { type Context, Hono } from 'hono'
import type { PgBoss } from 'pg-boss'
import { z } from 'zod'
import type { AuthEnv } from '../auth.ts'
import { can, forbidden } from '../authorize.ts'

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
    return c.json(await withRequesters(db, rows))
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
    const [item] = await withRequesters(db, [row.a])
    return c.json({
      ...(item ?? toApprovalItem(row.a, null)),
      contactName: row.contactName,
      channel: row.channel,
      lastMessage: last?.content ?? null,
      decidedBy: row.decidedBy,
    } satisfies ApprovalDetail)
  })

  const decide = (approve: boolean) => async (c: Context<AuthEnv>) => {
    if (!c.get('ability').can('update', 'Conversation')) return forbidden(c)
    // Approving can carry an edited draft and a wider yes; declining, a reason (a declined return tells the customer).
    const body = approveBody.parse(await c.req.json().catch(() => ({})))
    const user = c.get('user')
    const id = c.req.param('id') ?? ''
    const allow = approve ? body.allow : undefined
    if (allow && !c.get('ability').can('update', 'Workspace'))
      return c.json({ error: 'Only owners and admins can stop it asking' }, 403)
    const [ask] = allow ? await db.select().from(approvals).where(eq(approvals.id, id)) : []
    const options = ask && allowOptionsOf(ask)
    if (allow && !(options && (allow.scope === 'agent' || options.chat)))
      return c.json({ error: 'This one always asks you' }, 400)
    try {
      const done = await decideAsk(
        db,
        boss,
        id,
        { id: user.id, name: user.name, role: user.role, money: c.get('ability').can('manage', 'Money') },
        { approve, text: body.text },
      )
      const rule = ask && allow ? await allowFromAsk(db, ask, allow, user.id) : null
      return c.json({ ok: true, done, ruleId: rule?.id ?? null })
    } catch (err) {
      if (err instanceof ApprovalError) return c.json({ error: err.message }, 409)
      throw err
    }
  }
  app.post('/:id/approve', decide(true))
  // The owner's wider yeses: listed on AI permissions, added from a card's menu, removed any time.
  // A wider yes picked on an assistant card, which the chat itself approves: saved from the ask its tool call wrote.
  app.post('/tool-call/:toolCallId/allow', can('update', 'Workspace'), zValidator('json', allowChoice), async (c) => {
    const [ask] = await db
      .select()
      .from(approvals)
      .where(and(eq(approvals.toolCallId, c.req.param('toolCallId')), eq(approvals.status, 'pending')))
      .limit(1)
    if (!ask) return c.json({ error: 'This one was already answered' }, 409)
    try {
      const rule = await allowFromAsk(db, ask, c.req.valid('json'), c.get('user').id)
      return c.json({ ok: true, ruleId: rule.id })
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
