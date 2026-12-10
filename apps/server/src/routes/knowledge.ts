import {
  type Db,
  desc,
  endsAtFor,
  endsOnOf,
  eq,
  getWorkspace,
  knowledgeHistory,
  knowledgeSources,
  MAX_KNOWLEDGE_CHARS,
  rebuildChunks,
  restoreKnowledgeVersion,
  saveKnowledge,
} from '@harbor/db'
import {
  endsOnField,
  KNOWLEDGE_FILE_TYPES,
  type KnowledgeSource,
  type KnowledgeSourceDetail,
  knowledgeTextBody,
  knowledgeUrlBody,
  MAX_KNOWLEDGE_FILE_BYTES,
  updateKnowledgeBody,
} from '@harbor/shared'
import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'
import { fileText, SourceError } from '../knowledge-files.ts'
import { fetchPage } from '../web-pages.ts'

type Row = typeof knowledgeSources.$inferSelect

const toItem = (row: Row, timezone: string): KnowledgeSource => ({
  id: row.id,
  kind: row.kind,
  title: row.title,
  url: row.url,
  fileName: row.fileName,
  enabled: row.enabled,
  public: row.public,
  chars: row.content.length,
  preview: row.content.slice(0, 240),
  error: row.error,
  ...endsOnOf(row.endsAt, timezone),
  updatedAt: row.updatedAt.toISOString(),
})

export function knowledgeRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()
  // Each entry as the owner's screens show it: its end as a day in the shop's timezone.
  const item = async (row: Row) => toItem(row, (await getWorkspace(db)).timezone)

  const save = (values: typeof knowledgeSources.$inferInsert) => saveKnowledge(db, values)

  app.get('/', can('read', 'Workspace'), async (c) => {
    const rows = await db.select().from(knowledgeSources).orderBy(desc(knowledgeSources.createdAt))
    const { timezone } = await getWorkspace(db)
    return c.json(rows.map((r) => toItem(r, timezone)))
  })

  app.get('/:id', can('read', 'Workspace'), async (c) => {
    const [row] = await db
      .select()
      .from(knowledgeSources)
      .where(eq(knowledgeSources.id, c.req.param('id')))
    if (!row) return c.json({ error: 'Not found' }, 404)
    return c.json({ ...(await item(row)), content: row.content } satisfies KnowledgeSourceDetail)
  })

  app.post('/', can('update', 'Workspace'), zValidator('json', knowledgeTextBody), async (c) => {
    const { endsOn, ...body } = c.req.valid('json')
    const row = await save({
      kind: 'text',
      ...body,
      endsAt: await endsAtFor(db, endsOn ?? null),
      createdByUserId: c.get('user').id,
    })
    return c.json(await item(row), 201)
  })

  app.post('/url', can('update', 'Workspace'), zValidator('json', knowledgeUrlBody), async (c) => {
    const { url, endsOn } = c.req.valid('json')
    try {
      const page = await fetchPage(url)
      if (page.text.length < 40) throw new SourceError('Could not find readable text on that page')
      const title = (page.title || new URL(url).hostname).slice(0, 120)
      const row = await save({
        kind: 'url',
        title,
        url,
        content: page.text,
        endsAt: await endsAtFor(db, endsOn ?? null),
        createdByUserId: c.get('user').id,
      })
      return c.json(await item(row), 201)
    } catch (err) {
      if (err instanceof SourceError) return c.json({ error: err.message }, 422)
      throw err
    }
  })

  app.post(
    '/file',
    can('update', 'Workspace'),
    bodyLimit({
      maxSize: MAX_KNOWLEDGE_FILE_BYTES + 64 * 1024,
      onError: (c) => c.json({ error: 'Files can be up to 10 MB' }, 413),
    }),
    async (c) => {
      const form = await c.req.formData()
      const file = form.get('file')
      if (!(file instanceof File)) return c.json({ error: 'Choose a file' }, 400)
      const known =
        (KNOWLEDGE_FILE_TYPES as readonly string[]).includes(file.type) || /\.(pdf|txt|md|csv)$/i.test(file.name)
      if (!known) return c.json({ error: 'Use a PDF, text, Markdown or CSV file' }, 415)
      const endsOn = endsOnField.safeParse(form.get('endsOn') || null)
      if (!endsOn.success) return c.json({ error: 'Pick a day' }, 400)
      try {
        const text = await fileText(file)
        const title = file.name.replace(/\.[^.]+$/, '').slice(0, 120) || 'Document'
        const row = await save({
          kind: 'file',
          title,
          fileName: file.name,
          content: text,
          endsAt: await endsAtFor(db, endsOn.data),
          createdByUserId: c.get('user').id,
        })
        return c.json(await item(row), 201)
      } catch (err) {
        if (err instanceof SourceError) return c.json({ error: err.message }, 422)
        throw err
      }
    },
  )

  app.patch('/:id', can('update', 'Workspace'), zValidator('json', updateKnowledgeBody), async (c) => {
    const { endsOn, ...body } = c.req.valid('json')
    const [row] = await db
      .update(knowledgeSources)
      .set({
        ...body,
        ...(body.content !== undefined && { error: null }),
        ...(endsOn !== undefined && { endsAt: await endsAtFor(db, endsOn) }),
      })
      .where(eq(knowledgeSources.id, c.req.param('id')))
      .returning()
    if (!row) return c.json({ error: 'Not found' }, 404)
    if (body.content !== undefined || body.title !== undefined) await rebuildChunks(db, row.id, row.content, row.title)
    return c.json(await item(row))
  })

  app.get('/:id/versions', can('read', 'Workspace'), async (c) => c.json(await knowledgeHistory(db, c.req.param('id'))))

  app.post('/:id/restore/:versionId', can('update', 'Workspace'), async (c) => {
    const row = await restoreKnowledgeVersion(db, c.req.param('id'), c.req.param('versionId'))
    if (!row) return c.json({ error: 'Version not found' }, 404)
    return c.json(await item(row))
  })

  // Fetches a web page again, for when the shop updated its site.
  app.post('/:id/refresh', can('update', 'Workspace'), async (c) => {
    const [row] = await db
      .select()
      .from(knowledgeSources)
      .where(eq(knowledgeSources.id, c.req.param('id')))
    if (!row?.url) return c.json({ error: 'Not found' }, 404)
    try {
      const page = await fetchPage(row.url)
      const [updated] = await db
        .update(knowledgeSources)
        .set({ content: page.text.slice(0, MAX_KNOWLEDGE_CHARS), error: null })
        .where(eq(knowledgeSources.id, row.id))
        .returning()
      if (!updated) return c.json({ error: 'Not found' }, 404)
      await rebuildChunks(db, updated.id, updated.content, updated.title)
      return c.json(await item(updated))
    } catch (err) {
      if (!(err instanceof SourceError)) throw err
      await db.update(knowledgeSources).set({ error: err.message }).where(eq(knowledgeSources.id, row.id))
      return c.json({ error: err.message }, 422)
    }
  })

  app.delete('/:id', can('update', 'Workspace'), async (c) => {
    const deleted = await db
      .delete(knowledgeSources)
      .where(eq(knowledgeSources.id, c.req.param('id')))
      .returning({ id: knowledgeSources.id })
    if (deleted.length === 0) return c.json({ error: 'Not found' }, 404)
    return c.json({ ok: true })
  })

  return app
}
