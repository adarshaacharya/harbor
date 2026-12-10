import {
  checkSkillEdit,
  contactFlags,
  copySkillTo,
  draftSkillRule,
  flagSkillLines,
  freeSkillName,
  importSkill,
  readSkillFile,
  SkillFileError,
  skillDownload,
  suggestSkillChecks,
  testsMeetGoLive,
} from '@harbor/ai'
import {
  and,
  approvals,
  asc,
  changeRequests,
  type Db,
  endsAtFor,
  endsOnOf,
  eq,
  getWorkspace,
  inArray,
  isShopMember,
  messages,
  notifyUsers,
  playbookHistory,
  playbooks,
  restorePlaybookVersion,
  shopRole,
  skillVersions,
  sql,
  users,
} from '@harbor/db'
import {
  type ChangeRequest,
  type CopiedToShop,
  changeRequestBody,
  copyToShopBody,
  importSkillBody,
  type Playbook,
  type PlaybookBody,
  playbookBody,
  ruleDraftBody,
  SKILL_FILE_MAX_BYTES,
  type SkillFileRead,
  skillCheckBody,
  skillFile,
  suggestChecksBody,
} from '@harbor/shared'
import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { AuthEnv } from '../auth.ts'
import { can, editableShop } from '../authorize.ts'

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
  importedFrom: row.importedFrom,
  needsTests: row.needsTests,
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
    const id = c.req.param('id')
    const body = c.req.valid('json')
    const [was] = await db
      .select({ enabled: playbooks.enabled, needsTests: playbooks.needsTests })
      .from(playbooks)
      .where(eq(playbooks.id, id))
    if (!was) return c.json({ error: 'Playbook not found' }, 404)
    // A skill added from a file goes on only once its tests pass with it in place (as a Library agent goes live).
    const turningOn = was.needsTests && body.enabled && !was.enabled
    if (turningOn) {
      const run = await checkSkillEdit({ id, ...body })
      if (!(await testsMeetGoLive(run)))
        return c.json({ error: `Only ${run.passed} of ${run.total} tests pass. Fix it, then turn it on.`, run }, 409)
    }
    const [row] = await db
      .update(playbooks)
      .set({ ...(await values(body)), ...(turningOn && { needsTests: false }) })
      .where(eq(playbooks.id, id))
      .returning()
    if (!row) return c.json({ error: 'Playbook not found' }, 404)
    return c.json(await item(row))
  })

  // A skill as a file to share (SKILL.md in the open Agent Skills format, with its tests): nothing about the shop.
  app.get('/:id/file', can('read', 'Workspace'), async (c) => {
    const file = await skillDownload(c.req.param('id'))
    if (!file) return c.json({ error: 'Skill not found' }, 404)
    return c.body(file.bytes as Uint8Array<ArrayBuffer>, 200, {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${file.fileName}"`,
    })
  })

  // A skill file read for the owner to check before adding it: its words, links and contacts in it, what's left out.
  // No AI: the risky-line check is its own call, so the sheet opens at once.
  app.post(
    '/file/read',
    can('update', 'Workspace'),
    bodyLimit({
      maxSize: SKILL_FILE_MAX_BYTES + 64 * 1024,
      onError: (c) => c.json({ error: 'This file is too big. Skills are under 1 MB.' }, 413),
    }),
    async (c) => {
      const file = (await c.req.formData()).get('file')
      if (!(file instanceof File)) return c.json({ error: 'Choose a file' }, 400)
      try {
        const { skills, leftOut } = await readSkillFile(new Uint8Array(await file.arrayBuffer()))
        const read: SkillFileRead = {
          fileName: file.name.slice(0, 200),
          skills: await Promise.all(
            skills.map(async ({ skill, leftOut }) => ({
              skill,
              flags: contactFlags(skill),
              leftOut,
              name: await freeSkillName(skill.name),
            })),
          ),
          leftOut,
        }
        return c.json(read)
      } catch (err) {
        if (err instanceof SkillFileError) return c.json({ error: err.message }, 400)
        throw err
      }
    },
  )

  // The lines of a skill from a file worth a look (links and contacts, and what the Decisions model sees as risky).
  app.post('/file/flags', can('update', 'Workspace'), zValidator('json', skillFile), async (c) =>
    c.json({ flags: await flagSkillLines(c.req.valid('json')) }),
  )

  // Copies a skill to another shop the person runs, as Download then Add from file would: off there until its tests
  // pass. Their role there is checked, not here.
  app.post('/:id/copy', can('update', 'Workspace'), zValidator('json', copyToShopBody), async (c) => {
    const target = editableShop(c.get('shops'), c.req.valid('json').shopId, c.get('shop')?.id)
    if (!target) return c.json({ error: 'You can only copy to another shop you own or run' }, 403)
    const row = await copySkillTo(c.req.param('id'), target.id, c.get('shop')?.name ?? 'another shop')
    if (!row) return c.json({ error: 'Skill not found' }, 404)
    return c.json({ id: row.id, shop: target.name } satisfies CopiedToShop)
  })

  // Adds the skill the owner checked: off until its tests pass.
  app.post('/file', can('update', 'Workspace'), zValidator('json', importSkillBody), async (c) => {
    const { fileName, skill } = c.req.valid('json')
    const { row } = await importSkill(fileName, skill)
    return c.json(await item(row), 201)
  })

  // A teammate's change waiting for an owner or admin (Manifest's governance): the ones waiting on this skill.
  app.get('/:id/changes', can('read', 'Workspace'), async (c) => {
    const rows = await db
      .select({ row: changeRequests, by: users.name })
      .from(changeRequests)
      .leftJoin(users, eq(users.id, changeRequests.requestedByUserId))
      .where(and(eq(changeRequests.playbookId, c.req.param('id')), eq(changeRequests.status, 'waiting')))
      .orderBy(asc(changeRequests.createdAt))
    return c.json(
      rows.map(
        ({ row, by }): ChangeRequest => ({
          id: row.id,
          playbookId: row.playbookId,
          before: row.before,
          after: row.after,
          status: row.status,
          requestedBy: by,
          createdAt: row.createdAt.toISOString(),
        }),
      ),
    )
  })

  // A teammate (who can't change skills) asks for a change; owners and admins hear about it on their bell.
  app.post('/:id/changes', can('read', 'Workspace'), zValidator('json', changeRequestBody), async (c) => {
    const [skill] = await db
      .select()
      .from(playbooks)
      .where(eq(playbooks.id, c.req.param('id')))
    if (!skill) return c.json({ error: 'Skill not found' }, 404)
    const user = c.get('user')
    const [row] = await db
      .insert(changeRequests)
      .values({
        playbookId: skill.id,
        before: { trigger: skill.trigger, instructions: skill.instructions },
        after: c.req.valid('json'),
        requestedByUserId: user.id,
      })
      .returning()
    const deciders = await db
      .select({ id: users.id })
      .from(users)
      .where(and(isShopMember(), sql`${shopRole()} in ('owner', 'admin')`))
    await notifyUsers(
      db,
      deciders.map((d) => d.id),
      {
        kind: 'approval',
        actorType: 'user',
        actorUserId: user.id,
        body: `${user.name} asked to change the skill “${skill.name}”`,
      },
    )
    return c.json({ id: row?.id }, 201)
  })

  // Approved: the skill takes the words asked for, as its next version (kept in history, with Go back).
  app.post('/changes/:rid/approve', can('update', 'Workspace'), async (c) => {
    const [request] = await db
      .select()
      .from(changeRequests)
      .where(eq(changeRequests.id, c.req.param('rid')))
    if (request?.status !== 'waiting') return c.json({ error: 'Already decided' }, 409)
    const [row] = await db.update(playbooks).set(request.after).where(eq(playbooks.id, request.playbookId)).returning()
    await db
      .update(changeRequests)
      .set({ status: 'approved', decidedByUserId: c.get('user').id, decidedAt: new Date() })
      .where(eq(changeRequests.id, request.id))
    if (request.requestedByUserId)
      await notifyUsers(db, [request.requestedByUserId], {
        kind: 'approval',
        actorType: 'user',
        actorUserId: c.get('user').id,
        body: `Your change to “${row?.name ?? 'a skill'}” is live`,
      })
    return c.json(row ? await item(row) : null)
  })

  // Sent back: nothing changes; the teammate hears it wasn't used.
  app.post('/changes/:rid/send-back', can('update', 'Workspace'), async (c) => {
    const [request] = await db
      .update(changeRequests)
      .set({ status: 'sent_back', decidedByUserId: c.get('user').id, decidedAt: new Date() })
      .where(and(eq(changeRequests.id, c.req.param('rid')), eq(changeRequests.status, 'waiting')))
      .returning()
    if (!request) return c.json({ error: 'Already decided' }, 409)
    if (request.requestedByUserId)
      await notifyUsers(db, [request.requestedByUserId], {
        kind: 'approval',
        actorType: 'user',
        actorUserId: c.get('user').id,
        body: 'Your change to a skill was sent back',
      })
    return c.json({ ok: true })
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
