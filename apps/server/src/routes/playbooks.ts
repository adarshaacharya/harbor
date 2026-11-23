import { zValidator } from '@hono/zod-validator'
import { checkSkillEdit, suggestSkillChecks } from '@omni/ai'
import { asc, type Db, eq, playbookHistory, playbooks, restorePlaybookVersion, sql } from '@omni/db'
import { type Playbook, playbookBody, skillCheckBody, suggestChecksBody } from '@omni/shared'
import { Hono } from 'hono'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

type Stats = { playbook_id: string; total: number; last7d: number; last_at: string | null }

const toItem = (row: typeof playbooks.$inferSelect, s?: Stats): Playbook => ({
  id: row.id,
  name: row.name,
  trigger: row.trigger,
  instructions: row.instructions,
  enabled: row.enabled,
  agents: row.agents,
  source: row.source,
  checks: row.checks,
  runs: { total: s?.total ?? 0, last7d: s?.last7d ?? 0, lastAt: s?.last_at ? new Date(s.last_at).toISOString() : null },
})

/** Plain-language procedures the AI follows, with how often it followed each. */
export function playbookRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()

  app.get('/', can('read', 'Workspace'), async (c) => {
    const [rows, stats] = await Promise.all([
      db.select().from(playbooks).orderBy(asc(playbooks.createdAt)),
      db.execute<Stats>(sql`select playbook_id, count(*)::int as total,
        (count(*) filter (where created_at > now() - interval '7 days'))::int as last7d, max(created_at) as last_at
        from playbook_runs group by playbook_id`),
    ])
    const byId = new Map(stats.rows.map((s) => [s.playbook_id, s]))
    return c.json(rows.map((r) => toItem(r, byId.get(r.id))))
  })

  app.post('/', can('update', 'Workspace'), zValidator('json', playbookBody), async (c) => {
    const [row] = await db.insert(playbooks).values(c.req.valid('json')).returning()
    if (!row) return c.json({ error: 'Could not save' }, 500)
    return c.json(toItem(row), 201)
  })

  app.put('/:id', can('update', 'Workspace'), zValidator('json', playbookBody), async (c) => {
    const [row] = await db
      .update(playbooks)
      .set(c.req.valid('json'))
      .where(eq(playbooks.id, c.req.param('id')))
      .returning()
    if (!row) return c.json({ error: 'Playbook not found' }, 404)
    return c.json(toItem(row))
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

  app.get('/:id/versions', can('read', 'Workspace'), async (c) => c.json(await playbookHistory(db, c.req.param('id'))))

  app.post('/:id/restore/:versionId', can('update', 'Workspace'), async (c) => {
    const row = await restorePlaybookVersion(db, c.req.param('id'), c.req.param('versionId'))
    if (!row) return c.json({ error: 'Version not found' }, 404)
    return c.json(toItem(row))
  })

  app.delete('/:id', can('update', 'Workspace'), async (c) => {
    await db.delete(playbooks).where(eq(playbooks.id, c.req.param('id')))
    return c.json({ ok: true })
  })

  return app
}
