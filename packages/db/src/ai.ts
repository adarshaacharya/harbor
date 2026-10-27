import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { and, asc, eq, sql } from 'drizzle-orm'
import type { Db } from './index.ts'
import { aiSettings, knowledgeChunks, knowledgeSources } from './schema.ts'
import { requireShopId } from './tenant.ts'

// --- Secrets -------------------------------------------------------------------------------------

function secretKey() {
  const secret = process.env.BETTER_AUTH_SECRET
  if (!secret) throw new Error('BETTER_AUTH_SECRET is not set')
  return createHash('sha256').update(`${secret}:omni-secrets`).digest()
}

/** AES-256-GCM, stored as "v1.iv.tag.data" in base64url. Changing BETTER_AUTH_SECRET makes saved keys unreadable. */
export function encryptSecret(plain: string) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', secretKey(), iv)
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return ['v1', iv, cipher.getAuthTag(), data]
    .map((p) => (typeof p === 'string' ? p : p.toString('base64url')))
    .join('.')
}

export function decryptSecret(stored: string) {
  const [version, iv, tag, data] = stored.split('.')
  if (version !== 'v1' || !iv || !tag || !data) throw new Error('Unrecognised secret format')
  const decipher = createDecipheriv('aes-256-gcm', secretKey(), Buffer.from(iv, 'base64url'))
  decipher.setAuthTag(Buffer.from(tag, 'base64url'))
  return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8')
}

// --- Settings ------------------------------------------------------------------------------------

export type AiSettingsRow = typeof aiSettings.$inferSelect

export async function getAiSettings(db: Db): Promise<AiSettingsRow> {
  const [row] = await db.select().from(aiSettings)
  if (row) return row
  const [created] = await db.insert(aiSettings).values({}).onConflictDoNothing().returning()
  if (created) return created
  const [again] = await db.select().from(aiSettings)
  if (!again) throw new Error('ai_settings row missing')
  return again
}

const cached = new Map<string, { row: AiSettingsRow; at: number }>()
const CACHE_MS = 10_000

/** Call after saving, so this process (the playground) sees the change at once. */
export function clearAiSettingsCache() {
  cached.clear()
}

/** Settings for the worker's hot path, per shop. Saved changes reach it within a few seconds. */
export async function getAiSettingsCached(db: Db) {
  const shop = requireShopId()
  const hit = cached.get(shop)
  if (hit && Date.now() - hit.at <= CACHE_MS) return hit.row
  const row = await getAiSettings(db)
  cached.set(shop, { row, at: Date.now() })
  return row
}

// --- Knowledge -----------------------------------------------------------------------------------

const CHUNK_CHARS = 900
const OVERLAP_CHARS = 150

/** Splits text into passages of about 900 characters, on paragraph then sentence boundaries. */
export function chunkText(text: string) {
  const paragraphs = text
    .replace(/\r\n?/g, '\n')
    .split(/\n\s*\n/)
    .map((p) => p.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean)
  const pieces = paragraphs.flatMap((p) =>
    p.length <= CHUNK_CHARS ? [p] : (p.match(/[^.!?।\n]+[.!?।]*\s*|\n/g) ?? [p]).map((s) => s.trim()).filter(Boolean),
  )
  const chunks: string[] = []
  let current = ''
  for (const piece of pieces) {
    // A single sentence longer than a chunk is cut hard.
    const cut = CHUNK_CHARS - OVERLAP_CHARS
    for (let i = 0; i < piece.length; i += cut) {
      const part = piece.slice(i, i + cut)
      if (current && current.length + part.length + 2 > CHUNK_CHARS) {
        chunks.push(current)
        current = current.slice(-OVERLAP_CHARS).replace(/^\S*\s/, '')
      }
      current = current ? `${current}\n\n${part}` : part
    }
  }
  if (current) chunks.push(current)
  return chunks
}

/** Rebuilds a source's passages from its content. */
export async function rebuildChunks(db: Db, sourceId: string, content: string, title: string) {
  await db.transaction(async (tx) => {
    await tx.delete(knowledgeChunks).where(eq(knowledgeChunks.sourceId, sourceId))
    // The title is part of every passage, so "Returns" finds the returns policy even if the text never says it.
    const rows = chunkText(content).map((chunk, position) => ({ sourceId, position, content: `${title}\n${chunk}` }))
    if (rows.length) await tx.insert(knowledgeChunks).values(rows)
  })
}

export type KnowledgeHit = { title: string; content: string; score: number }

/** A search text's embedding and the "provider/model" that made it; rows of other models are not compared. */
export type QueryVector = { model: string; values: number[] }

export const vectorLiteral = (values: number[]) => `[${values.join(',')}]`

/**
 * Merges ranked lists by reciprocal rank fusion: an item near the top of either list ranks high, one found by
 * both ranks highest. Used to join search by meaning with search by words.
 */
export function fuseRanked<T>(lists: T[][], key: (item: T) => string, limit: number) {
  const scored = new Map<string, { item: T; score: number }>()
  for (const list of lists) {
    list.forEach((item, rank) => {
      const k = key(item)
      const entry = scored.get(k) ?? { item, score: 0 }
      entry.score += 1 / (60 + rank)
      scored.set(k, entry)
    })
  }
  return [...scored.values()].sort((a, b) => b.score - a.score).slice(0, limit)
}

/**
 * Rows closer in meaning than this count as related (cosine similarity). Kept low: OpenAI's small model scores
 * "red dress" against "maroon kurta" about 0.19 and unrelated chat about 0.08; the AI judges what it gets.
 */
export const MIN_SIMILARITY = 0.12

/**
 * Passages matching any word of the query, ranked by full-text rank plus trigram similarity (which
 * also catches spelling variants such as "delivary"), joined with passages close in meaning when the
 * query's embedding is given. Disabled sources are skipped.
 */
export async function searchKnowledge(db: Db, query: string, limit = 5, near?: QueryVector): Promise<KnowledgeHit[]> {
  const words = [
    ...new Set(
      query
        .toLowerCase()
        .match(/[\p{L}\p{M}\p{N}]+/gu)
        ?.filter((w) => w.length > 1),
    ),
  ].slice(0, 12)
  const byWords = words.length ? await searchKnowledgeWords(db, words, limit * 2) : []
  if (!near) return byWords.slice(0, limit).map(({ id: _, ...hit }) => hit)
  const vec = vectorLiteral(near.values)
  const byMeaning = await db.execute<KnowledgeHit & { id: string }>(sql`
    select c.id, s.title, c.content, (1 - (c.embedding <=> ${vec}::vector))::float as score
    from knowledge_chunks c
    join knowledge_sources s on s.id = c.source_id and s.enabled
    where c.embedding_model = ${near.model} and 1 - (c.embedding <=> ${vec}::vector) > ${MIN_SIMILARITY}
    order by c.embedding <=> ${vec}::vector
    limit ${limit * 2}`)
  return fuseRanked([byMeaning.rows, byWords], (h) => h.id, limit).map(({ item: { id: _, ...hit }, score }) => ({
    ...hit,
    score,
  }))
}

async function searchKnowledgeWords(db: Db, words: string[], limit: number) {
  const tsquery = words.map((w) => `${w}:*`).join(' | ')
  // Best trigram match of any single query word, so one misspelt word still finds its passage.
  const fuzzy = sql`(select max(word_similarity(w, c.content)) from unnest(string_to_array(${words.join(' ')}, chr(32))) w where length(w) > 3)`
  const result = await db.execute<KnowledgeHit & { id: string }>(sql`
    select c.id, s.title, c.content, (ts_rank(c.search, q) + coalesce(${fuzzy}, 0))::float as score
    from knowledge_chunks c
    join knowledge_sources s on s.id = c.source_id and s.enabled
    cross join to_tsquery('simple', ${tsquery}) q
    where c.search @@ q or ${fuzzy} > 0.45
    order by score desc
    limit ${limit}`)
  return result.rows
}

/** Up to this much text goes straight into the prompt; past it the AI searches instead. */
const INLINE_CHARS = 8_000

/**
 * What the agent is told about the knowledge base. Small ones (the usual FAQ page and a few policies)
 * are included whole, which answers better than search; large ones are listed by title.
 */
export async function knowledgeForPrompt(db: Db): Promise<{ inline: string | null; titles: string[] }> {
  const sources = await db
    .select({ title: knowledgeSources.title, content: knowledgeSources.content })
    .from(knowledgeSources)
    .where(and(eq(knowledgeSources.enabled, true), sql`${knowledgeSources.content} <> ''`))
    .orderBy(asc(knowledgeSources.createdAt))
  const total = sources.reduce((n, s) => n + s.content.length, 0)
  if (sources.length === 0) return { inline: null, titles: [] }
  if (total <= INLINE_CHARS) {
    return { inline: sources.map((s) => `## ${s.title}\n${s.content.trim()}`).join('\n\n'), titles: [] }
  }
  return { inline: null, titles: sources.map((s) => s.title) }
}
