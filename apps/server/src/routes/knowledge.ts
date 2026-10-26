import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { zValidator } from '@hono/zod-validator'
import { type Db, desc, eq, knowledgeSources, rebuildChunks } from '@omni/db'
import {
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

const toItem = (row: Row): KnowledgeSource => ({
  id: row.id,
  kind: row.kind,
  title: row.title,
  url: row.url,
  fileName: row.fileName,
  enabled: row.enabled,
  chars: row.content.length,
  preview: row.content.slice(0, 240),
  error: row.error,
  updatedAt: row.updatedAt.toISOString(),
})

class SourceError extends Error {}

/** Loopback, private, link-local and similar addresses: the server must not fetch these for a user. */
function isPrivateAddress(ip: string) {
  if (isIP(ip) === 6) {
    const v6 = ip.toLowerCase()
    if (v6.startsWith('::ffff:')) return isPrivateAddress(v6.slice(7))
    return v6 === '::1' || v6 === '::' || /^f[cd]/.test(v6) || /^fe[89ab]/.test(v6)
  }
  const [a = 0, b = 0] = ip.split('.').map(Number)
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    a >= 224
  )
}

async function assertPublicUrl(raw: string) {
  const url = new URL(raw)
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new SourceError('Only http and https links work')
  const host = url.hostname.replace(/^\[|\]$/g, '')
  const addresses = isIP(host) ? [{ address: host }] : await lookup(host, { all: true }).catch(() => [])
  if (addresses.length === 0) throw new SourceError('That website could not be found')
  if (addresses.some((a) => isPrivateAddress(a.address)))
    throw new SourceError('That address is not on the public internet')
  return url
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
  let url = await assertPublicUrl(raw)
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
      url = await assertPublicUrl(new URL(location, url).toString())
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
    return c.json(rows.map(toItem))
  })

  app.get('/:id', can('read', 'Workspace'), async (c) => {
    const [row] = await db
      .select()
      .from(knowledgeSources)
      .where(eq(knowledgeSources.id, c.req.param('id')))
    if (!row) return c.json({ error: 'Not found' }, 404)
    return c.json({ ...toItem(row), content: row.content } satisfies KnowledgeSourceDetail)
  })

  app.post('/', can('update', 'Workspace'), zValidator('json', knowledgeTextBody), async (c) => {
    const row = await save({ kind: 'text', ...c.req.valid('json'), createdByUserId: c.get('user').id })
    return c.json(toItem(row), 201)
  })

  app.post('/url', can('update', 'Workspace'), zValidator('json', knowledgeUrlBody), async (c) => {
    const { url } = c.req.valid('json')
    try {
      const page = await fetchPage(url)
      if (page.text.length < 40) throw new SourceError('Could not find readable text on that page')
      const title = (page.title || new URL(url).hostname).slice(0, 120)
      const row = await save({ kind: 'url', title, url, content: page.text, createdByUserId: c.get('user').id })
      return c.json(toItem(row), 201)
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
      try {
        const text = await fileText(file)
        const title = file.name.replace(/\.[^.]+$/, '').slice(0, 120) || 'Document'
        const row = await save({
          kind: 'file',
          title,
          fileName: file.name,
          content: text,
          createdByUserId: c.get('user').id,
        })
        return c.json(toItem(row), 201)
      } catch (err) {
        if (err instanceof SourceError) return c.json({ error: err.message }, 422)
        throw err
      }
    },
  )

  app.patch('/:id', can('update', 'Workspace'), zValidator('json', updateKnowledgeBody), async (c) => {
    const body = c.req.valid('json')
    const [row] = await db
      .update(knowledgeSources)
      .set({ ...body, ...(body.content !== undefined && { error: null }) })
      .where(eq(knowledgeSources.id, c.req.param('id')))
      .returning()
    if (!row) return c.json({ error: 'Not found' }, 404)
    if (body.content !== undefined || body.title !== undefined) await rebuildChunks(db, row.id, row.content, row.title)
    return c.json(toItem(row))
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
      return c.json(toItem(updated))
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
