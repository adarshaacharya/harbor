import { zValidator } from '@hono/zod-validator'
import { checkSkillEdit, draftSkillRule, suggestSkillChecks } from '@omni/ai'
import {
  and,
  approvals,
  asc,
  type Db,
  endsAtFor,
  endsOnOf,
  eq,
  getWorkspace,
  inArray,
  messages,
  playbookHistory,
  playbooks,
  restorePlaybookVersion,
  skillVersions,
  sql,
} from '@omni/db'
import {
  type Playbook,
  type PlaybookBody,
  playbookBody,
  ruleDraftBody,
  skillCheckBody,
  suggestChecksBody,
} from '@omni/shared'
import { Hono } from 'hono'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

type Stats = { playbook_id: string; total: number; last7d: number; last_at: string | null }
type Version = { version: number; savedBy: Playbook['savedBy'] }

const toItem = (row: typeof playbooks.$inferSelect, timezone: string, s?: Stats, v?: Version): Playbook => ({
  id: row.id,
  name: row.name,
  trigger: row.trigger,
  instructions: row.instructions,
  enabled: row.enabled,
  agents: row.agents,
  source: row.source,
  checks: row.checks,
  uses: row.uses,
  handOver: row.handOver,
  tone: row.tone,
  ...endsOnOf(row.endsAt, timezone),
  runs: { total: s?.total ?? 0, last7d: s?.last7d ?? 0, lastAt: s?.last_at ? new Date(s.last_at).toISOString() : null },
  version: v?.version ?? 1,
  savedBy: v?.savedBy ?? null,
})

/** Plain-language procedures the AI follows, with how often it followed each. */
export function playbookRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()
  const item = async (row: typeof playbooks.$inferSelect) =>
    toItem(row, (await getWorkspace(db)).timezone, undefined, (await skillVersions(db, [row.id])).get(row.id))
  /** The body as columns: an "until" day becomes its end in the shop's timezone; left out, the end stays. */
  const values = async ({ endsOn, ...body }: PlaybookBody) => ({
    ...body,
    ...(endsOn !== undefined && { endsAt: await endsAtFor(db, endsOn) }),
  })

  app.get('/', can('read', 'Workspace'), async (c) => {
    const { timezone } = await getWorkspace(db)
    const [rows, stats, versions] = await Promise.all([
      db.select().from(playbooks).orderBy(asc(playbooks.createdAt)),
      db.execute<Stats>(sql`select playbook_id, count(*)::int as total,
        (count(*) filter (where created_at > now() - interval '7 days'))::int as last7d, max(created_at) as last_at
        from playbook_runs group by playbook_id`),
      skillVersions(db),
    ])
    const byId = new Map(stats.rows.map((s) => [s.playbook_id, s]))
    return c.json(rows.map((r) => toItem(r, timezone, byId.get(r.id), versions.get(r.id))))
  })

  app.post('/', can('update', 'Workspace'), zValidator('json', playbookBody), async (c) => {
    const [row] = await db
      .insert(playbooks)
      .values(await values(c.req.valid('json')))
      .returning()
    if (!row) return c.json({ error: 'Could not save' }, 500)
    return c.json(await item(row), 201)
  })

  app.put('/:id', can('update', 'Workspace'), zValidator('json', playbookBody), async (c) => {
    const [row] = await db
      .update(playbooks)
      .set(await values(c.req.valid('json')))
      .where(eq(playbooks.id, c.req.param('id')))
      .returning()
    if (!row) return c.json({ error: 'Playbook not found' }, 404)
    return c.json(await item(row))
  })

  // A skill's new words checked before they're saved: the tests it can change run with them in place. Nothing is
  // saved; the owner chooses after seeing what broke. Uses the shop's AI, so only when they press Save.
  app.post('/check', can('update', 'Workspace'), zValidator('json', skillCheckBody), async (c) =>
    c.json(await checkSkillEdit(c.req.valid('json'))),
  )

  // The skill's "must happen before" lines, drafted from its words for the owner to keep or drop.
  app.post('/suggest-checks', can('update', 'Workspace'), zValidator('json', suggestChecksBody), async (c) =>
    c.json({ checks: await suggestSkillChecks(c.req.valid('json')) }),
  )

  // "Keep this as a rule?" after a teammate corrects an AI reply, or changes an AI draft before sending: a rule
  // drafted from their words, or null when it's a fact. Nothing is saved; keeping it goes through the skill editor.
  app.post('/rule-draft', can('update', 'Workspace'), zValidator('json', ruleDraftBody), async (c) => {
    const { text, messageId, approvalId } = c.req.valid('json')
    const [corrected] = messageId
      ? await db
          .select({ conversationId: messages.conversationId, at: messages.createdAt, aiReply: messages.content })
          .from(messages)
          .where(and(eq(messages.id, messageId), eq(messages.senderType, 'ai'), eq(messages.direction, 'outbound')))
      : approvalId
        ? await db
            .select({ conversationId: approvals.conversationId, at: approvals.createdAt, aiReply: approvals.text })
            .from(approvals)
            .where(and(eq(approvals.id, approvalId), inArray(approvals.kind, ['reply', 'nudge'])))
        : []
    if (!corrected?.conversationId || !corrected.aiReply)
      return c.json({ error: 'Only the AI’s replies can be corrected' }, 400)
    const { conversationId, at, aiReply } = corrected
    if (aiReply.trim() === text) return c.json({ draft: null })
    return c.json({ draft: await draftSkillRule(db, { conversationId, at, aiReply, correction: text }) })
  })

  app.get('/:id/versions', can('read', 'Workspace'), async (c) => c.json(await playbookHistory(db, c.req.param('id'))))

  app.post('/:id/restore/:versionId', can('update', 'Workspace'), async (c) => {
    const row = await restorePlaybookVersion(db, c.req.param('id'), c.req.param('versionId'))
    if (!row) return c.json({ error: 'Version not found' }, 404)
    return c.json(await item(row))
  })

  app.delete('/:id', can('update', 'Workspace'), async (c) => {
    await db.delete(playbooks).where(eq(playbooks.id, c.req.param('id')))
    return c.json({ ok: true })
  })

  return app
}
