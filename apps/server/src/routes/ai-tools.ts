import { callTool } from '@harbor/ai'
import {
  aiToolCalls,
  aiTools,
  asc,
  type Db,
  decryptSecret,
  desc,
  encryptSecret,
  eq,
  getWorkspace,
  playbooks,
  sql,
} from '@harbor/db'
import { ACTION_TEMPLATES, type AiTool, type AiToolCall, aiToolBody, templatesFor } from '@harbor/shared'
import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { z } from 'zod'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

type Stats = { tool_id: string; calls7d: number; failed7d: number; last_at: string | null }

const toItem = (row: typeof aiTools.$inferSelect, s?: Stats): AiTool => ({
  id: row.id,
  name: row.name,
  description: row.description,
  kind: row.kind,
  method: row.method,
  url: row.url,
  params: row.params,
  auth: row.auth,
  authHeader: row.authHeader,
  hasSecret: Boolean(row.secretEncrypted),
  enabled: row.enabled,
  agents: row.agents,
  templateKey: row.templateKey,
  stats: {
    calls7d: s?.calls7d ?? 0,
    failed7d: s?.failed7d ?? 0,
    lastAt: s?.last_at ? new Date(s.last_at).toISOString() : null,
  },
})

const testBody = aiToolBody.extend({
  /** An existing tool's id, so a test can reuse its saved secret. */
  id: z.uuid().optional(),
  input: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
  customer: z
    .object({ name: z.string().optional(), phone: z.string().optional(), email: z.string().optional() })
    .optional(),
})

/** The shop's own API tools for the AI: definitions, a test runner and the call log. */
export function aiToolRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()

  app.get('/', can('read', 'Workspace'), async (c) => {
    const [rows, stats] = await Promise.all([
      db.select().from(aiTools).orderBy(asc(aiTools.createdAt)),
      db.execute<Stats>(sql`select tool_id,
        (count(*) filter (where created_at > now() - interval '7 days'))::int as calls7d,
        (count(*) filter (where created_at > now() - interval '7 days' and not ok))::int as failed7d,
        max(created_at) as last_at from ai_tool_calls group by tool_id`),
    ])
    const byId = new Map(stats.rows.map((s) => [s.tool_id, s]))
    return c.json(rows.map((r) => toItem(r, byId.get(r.id))))
  })

  // Ready-made connections, the shop's country first, each saying whether it's already added.
  app.get('/templates', can('read', 'Workspace'), async (c) => {
    const [{ country }, added] = await Promise.all([
      getWorkspace(db),
      db.selectDistinct({ key: aiTools.templateKey }).from(aiTools),
    ])
    const keys = new Set(added.map((a) => a.key))
    return c.json(templatesFor(country).map((t) => ({ ...t, added: keys.has(t.key) })))
  })

  // A template's tools with the shop's key, and (when asked) its skill, so the AI knows when to use them.
  app.post(
    '/templates/:key',
    can('update', 'Workspace'),
    zValidator('json', z.object({ secret: z.string().trim().min(1).max(500), addSkill: z.boolean() })),
    async (c) => {
      const template = ACTION_TEMPLATES.find((t) => t.key === c.req.param('key'))
      if (!template) return c.json({ error: 'No such template' }, 404)
      const { secret, addSkill } = c.req.valid('json')
      const secretEncrypted = encryptSecret(`${template.secretPrefix ?? ''}${secret}${template.secretSuffix ?? ''}`)
      const rows = await db.transaction(async (tx) => {
        const added = await tx
          .insert(aiTools)
          .values(
            template.tools.map(({ summary: _summary, ...t }) => ({
              ...t,
              name: `${t.name} (${template.name})`,
              secretEncrypted,
              enabled: true,
              templateKey: template.key,
            })),
          )
          .returning()
        if (addSkill) {
          const { offer: _offer, ...skill } = template.skill
          await tx.insert(playbooks).values({ ...skill, enabled: true })
        }
        return added
      })
      return c.json(
        rows.map((r) => toItem(r)),
        201,
      )
    },
  )

  app.post('/', can('update', 'Workspace'), zValidator('json', aiToolBody), async (c) => {
    const { secret, ...body } = c.req.valid('json')
    const [row] = await db
      .insert(aiTools)
      .values({ ...body, secretEncrypted: secret ? encryptSecret(secret) : null })
      .returning()
    if (!row) return c.json({ error: 'Could not save' }, 500)
    return c.json(toItem(row), 201)
  })

  app.put('/:id', can('update', 'Workspace'), zValidator('json', aiToolBody), async (c) => {
    const { secret, ...body } = c.req.valid('json')
    const [row] = await db
      .update(aiTools)
      .set({
        ...body,
        ...(secret ? { secretEncrypted: encryptSecret(secret) } : {}),
        ...(body.auth === 'none' ? { secretEncrypted: null } : {}),
      })
      .where(eq(aiTools.id, c.req.param('id')))
      .returning()
    if (!row) return c.json({ error: 'Tool not found' }, 404)
    return c.json(toItem(row))
  })

  app.delete('/:id', can('update', 'Workspace'), async (c) => {
    await db.delete(aiTools).where(eq(aiTools.id, c.req.param('id')))
    return c.json({ ok: true })
  })

  // Runs the tool as configured in the form (saved or not) with sample inputs. Action tools run for real.
  app.post('/test', can('update', 'Workspace'), zValidator('json', testBody), async (c) => {
    const { id, input, customer, secret, ...tool } = c.req.valid('json')
    const [saved] = id ? await db.select().from(aiTools).where(eq(aiTools.id, id)) : []
    const key = secret ?? (saved?.secretEncrypted && tool.auth !== 'none' ? decryptSecret(saved.secretEncrypted) : null)
    const result = await callTool(tool, key, input, customer ?? {})
    if (saved) {
      await db.insert(aiToolCalls).values({
        toolId: saved.id,
        input,
        ok: result.ok,
        status: result.status,
        durationMs: result.durationMs,
        error: result.error,
      })
    }
    return c.json({ ...result, body: result.body.slice(0, 20_000) })
  })

  app.get('/:id/calls', can('read', 'Workspace'), async (c) => {
    const rows = await db
      .select()
      .from(aiToolCalls)
      .where(eq(aiToolCalls.toolId, c.req.param('id')))
      .orderBy(desc(aiToolCalls.createdAt))
      .limit(20)
    return c.json(
      rows.map(
        (r): AiToolCall => ({
          id: r.id,
          ok: r.ok,
          status: r.status,
          durationMs: r.durationMs,
          input: r.input,
          error: r.error,
          conversationId: r.conversationId,
          createdAt: r.createdAt.toISOString(),
        }),
      ),
    )
  })

  return app
}
