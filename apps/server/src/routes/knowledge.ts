import { zValidator } from '@hono/zod-validator'
import { assertPublicUrl, UnsafeUrlError } from '@omni/connectors'
import {
  type Db,
  desc,
  endsAtFor,
  endsOnOf,
  eq,
  getWorkspace,
  knowledgeHistory,
  knowledgeSources,
  rebuildChunks,
  restoreKnowledgeVersion,
} from '@omni/db'
import {
  endsOnField,
  KNOWLEDGE_FILE_TYPES,
  type KnowledgeSource,
  type KnowledgeSourceDetail,
  knowledgeTextBody,
  knowledgeUrlBody,
  MAX_KNOWLEDGE_FILE_BYTES,
  updateKnowledgeBody,
} from '@omni/shared'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { extractText, getDocumentProxy } from 'unpdf'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

const MAX_PAGE_BYTES = 3 * 1024 * 1024
const MAX_CONTENT_CHARS = 200_000
const FETCH_TIMEOUT_MS = 12_000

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

class SourceError extends Error {}

async function assertPublic(raw: string) {
  try {
    return await assertPublicUrl(raw)
  } catch (err) {
    if (err instanceof UnsafeUrlError) throw new SourceError(err.message)
    throw err
  }
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }

/** Readable text from a web page: drops scripts, styles, navigation and footers, keeps headings and paragraphs as lines. */
function htmlToText(html: string) {
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.trim()
  const body = html
    .replace(/<(script|style|noscript|svg|nav|footer|header|form|iframe)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article)[^>]*>/gi, '\n')
    .replace(/<li[^>]*>/gi, '\n• ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, code: string) => {
      if (code.startsWith('#')) {
        const n = code[1]?.toLowerCase() === 'x' ? Number.parseInt(code.slice(2), 16) : Number(code.slice(1))
        return Number.isFinite(n) ? String.fromCodePoint(n) : m
      }
      return ENTITIES[code.toLowerCase()] ?? m
    })
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return { title, text: body }
}

/** Follows up to three redirects by hand, checking each hop is a public address. */
async function fetchPage(raw: string) {
  let url = await assertPublic(raw)
  for (let hop = 0; hop < 4; hop++) {
    const res = await fetch(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: { 'User-Agent': 'OmniInbox/1.0 (knowledge import)', Accept: 'text/html,text/plain' },
    }).catch(() => {
      throw new SourceError('The website did not respond')
    })
    const location = res.headers.get('location')
    if (res.status >= 300 && res.status < 400 && location) {
      url = await assertPublic(new URL(location, url).toString())
      continue
    }
    if (!res.ok) throw new SourceError(`The website answered ${res.status}`)
    const type = res.headers.get('content-type') ?? ''
    if (!/text\/html|text\/plain|application\/xhtml/.test(type)) throw new SourceError('That link is not a web page')
    if (Number(res.headers.get('content-length') ?? 0) > MAX_PAGE_BYTES) throw new SourceError('That page is too large')
    const body = await res.text()
    if (body.length > MAX_PAGE_BYTES) throw new SourceError('That page is too large')
    return type.includes('text/plain') ? { title: undefined, text: body.trim() } : htmlToText(body)
  }
  throw new SourceError('Too many redirects')
}

async function fileText(file: File) {
  if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
    const pdf = await getDocumentProxy(new Uint8Array(await file.arrayBuffer())).catch(() => {
      throw new SourceError('That PDF could not be opened')
    })
    const { text } = await extractText(pdf, { mergePages: true })
    if (!text.trim()) throw new SourceError('That PDF has no text in it (scanned pages are not read yet)')
    return text
  }
  return file.text()
}

export function knowledgeRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()
  // Each entry as the owner's screens show it: its end as a day in the shop's timezone.
  const item = async (row: Row) => toItem(row, (await getWorkspace(db)).timezone)

  async function save(values: typeof knowledgeSources.$inferInsert) {
    const content = (values.content ?? '').slice(0, MAX_CONTENT_CHARS)
    const [row] = await db
      .insert(knowledgeSources)
      .values({ ...values, content })
      .returning()
    if (!row) throw new Error('knowledge insert failed')
    await rebuildChunks(db, row.id, content, row.title)
    return row
  }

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
        .set({ content: page.text.slice(0, MAX_CONTENT_CHARS), error: null })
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
