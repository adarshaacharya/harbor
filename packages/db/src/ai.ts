import { type KnowledgeVersion, ONE_KEY_GATEWAYS } from '@harbor/shared'
import { and, asc, desc, eq, sql } from 'drizzle-orm'
import { inForceSql, knowledgeInForce } from './ends.ts'
import type { Db } from './index.ts'
import { restoreRevision } from './revisions.ts'
import { type AiEachSetup, aiSettings, knowledgeChunks, knowledgeSources, revisions } from './schema.ts'
import { requireShopId } from './tenant.ts'

// --- Settings ------------------------------------------------------------------------------------

export type AiSettingsRow = typeof aiSettings.$inferSelect

/**
 * Whether a chat model is set up in Settings → Models, keys & usage: a provider, a model and its saved key (a custom
 * OpenAI-compatible server, like Ollama, may need none). Keys are only ever read from here, never from env.
 */
export const aiModelReady = (s: AiSettingsRow) =>
  Boolean(s.provider && s.model && (s.provider === 'custom' || s.apiKeyEncrypted))

/** The key last pasted for a provider in any job (encrypted), or null. A custom server's key isn't kept. */
export const savedKeyOf = (s: Pick<AiSettingsRow, 'savedKeys'>, provider: string | null) =>
  (provider && provider !== 'custom' && s.savedKeys[provider]?.encrypted) || null

/**
 * The saved key the photo model uses: its own, else the writing or search key when it is the same provider (a
 * shop with an OpenAI or Gemini key needs nothing new), else the one kept for that provider. Encrypted; null when
 * none fits.
 */
export function photoKeyOf(s: AiSettingsRow) {
  const p = s.photoProvider
  if (!p) return null
  if (s.photoKeyEncrypted) return s.photoKeyEncrypted
  if (s.provider === p && s.apiKeyEncrypted) return s.apiKeyEncrypted
  if (s.embeddingProvider === p && s.embeddingKeyEncrypted) return s.embeddingKeyEncrypted
  return savedKeyOf(s, p)
}

/**
 * Whether one gateway key (OpenRouter, Vercel) runs every job: writing on it, and photos and search on the same key
 * with no keys of their own. Otherwise each job is set up on its own.
 */
export const onOneKey = (s: AiSettingsRow) =>
  Boolean(
    s.provider &&
      (ONE_KEY_GATEWAYS as readonly string[]).includes(s.provider) &&
      s.apiKeyEncrypted &&
      s.photoProvider === s.provider &&
      !s.photoKeyEncrypted &&
      s.embeddingProvider === s.provider &&
      !s.embeddingKeyEncrypted,
  )

/** The job columns as they are now, kept before one key takes over (see eachSetup). */
export const eachSetupOf = (s: AiSettingsRow): AiEachSetup => ({
  provider: s.provider,
  model: s.model,
  baseUrl: s.baseUrl,
  apiKeyEncrypted: s.apiKeyEncrypted,
  apiKeyHint: s.apiKeyHint,
  photoProvider: s.photoProvider,
  photoModel: s.photoModel,
  photoKeyEncrypted: s.photoKeyEncrypted,
  photoKeyHint: s.photoKeyHint,
  embeddingProvider: s.embeddingProvider,
  embeddingModel: s.embeddingModel,
  embeddingBaseUrl: s.embeddingBaseUrl,
  embeddingKeyEncrypted: s.embeddingKeyEncrypted,
  embeddingKeyHint: s.embeddingKeyHint,
  voiceProvider: s.voiceProvider,
  voiceModel: s.voiceModel,
  voiceKeyEncrypted: s.voiceKeyEncrypted,
  voiceKeyHint: s.voiceKeyHint,
  decisionsModel: s.decisionsModel,
})

/** Whether photos are read: a vision model is chosen and a key fits it. */
export const aiPhotoReady = (s: AiSettingsRow) => Boolean(s.photoProvider && s.photoModel && photoKeyOf(s))

/** Whether the AI may answer: switched on in Settings → AI assistant, with a model set up. */
export const aiOn = (s: AiSettingsRow) => s.enabled && aiModelReady(s)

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

/** A knowledge entry keeps at most this much text. */
export const MAX_KNOWLEDGE_CHARS = 200_000

/** Saves a knowledge entry and makes its passages searchable. */
export async function saveKnowledge(db: Db, values: typeof knowledgeSources.$inferInsert) {
  const content = (values.content ?? '').slice(0, MAX_KNOWLEDGE_CHARS)
  const [row] = await db
    .insert(knowledgeSources)
    .values({ ...values, content })
    .returning()
  if (!row) throw new Error('knowledge insert failed')
  await rebuildChunks(db, row.id, content, row.title)
  return row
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
 * query's embedding is given. Sources that are off or ended are skipped.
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
    join knowledge_sources s on s.id = c.source_id and ${inForceSql('s')}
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
    join knowledge_sources s on s.id = c.source_id and ${inForceSql('s')}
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
export async function knowledgeForPrompt(
  db: Db,
  /** A source to leave out: one a test run replaces with its own words. */
  without?: string | null,
): Promise<{ inline: string | null; titles: string[] }> {
  const sources = await db
    .select({ title: knowledgeSources.title, content: knowledgeSources.content })
    .from(knowledgeSources)
    .where(
      and(
        knowledgeInForce,
        sql`${knowledgeSources.content} <> ''`,
        without ? sql`${knowledgeSources.id} <> ${without}` : undefined,
      ),
    )
    .orderBy(asc(knowledgeSources.createdAt))
  const total = sources.reduce((n, s) => n + s.content.length, 0)
  if (sources.length === 0) return { inline: null, titles: [] }
  if (total <= INLINE_CHARS) {
    return { inline: sources.map((s) => `## ${s.title}\n${s.content.trim()}`).join('\n\n'), titles: [] }
  }
  return { inline: null, titles: sources.map((s) => s.title) }
}

/** A typed knowledge entry's saved versions of its words, newest first (turning it on or off isn't listed). */
export async function knowledgeHistory(db: Db, sourceId: string): Promise<KnowledgeVersion[]> {
  const rows = await db
    .select({ id: revisions.id, snapshot: revisions.snapshot, createdAt: revisions.createdAt })
    .from(revisions)
    .where(
      and(
        eq(revisions.kind, 'knowledge'),
        eq(revisions.itemId, sourceId),
        sql`${revisions.source} <> 'delete'`,
        sql`(cardinality(${revisions.changedKeys}) = 0 or ${revisions.changedKeys} && array['title', 'content'])`,
      ),
    )
    .orderBy(desc(revisions.version))
    .limit(50)
  return rows.map((r, i) => ({
    id: r.id,
    title: String(r.snapshot.title ?? ''),
    content: String(r.snapshot.content ?? ''),
    createdAt: r.createdAt.toISOString(),
    current: i === 0,
  }))
}

/**
 * Puts an earlier version's words back (re-indexed for search); it is saved as the newest version, so a restore can
 * be undone too.
 */
export async function restoreKnowledgeVersion(db: Db, sourceId: string, versionId: string) {
  const [version] = await db.select({ itemId: revisions.itemId }).from(revisions).where(eq(revisions.id, versionId))
  if (version?.itemId !== sourceId) return undefined
  const restored = await restoreRevision(db, versionId, ['title', 'content'])
  if (!restored.ok) return undefined
  const [row] = await db.select().from(knowledgeSources).where(eq(knowledgeSources.id, sourceId))
  return row
}
