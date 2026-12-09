import { embedderFor, embedWith, readPhoto } from '@harbor/ai'
import {
  aiLimitCached,
  and,
  type Db,
  desc,
  eq,
  getAiSettingsCached,
  gt,
  inShop,
  isNull,
  knowledgeChunks,
  messages,
  ne,
  or,
  organizations,
  productSearchText,
  products,
  sql,
} from '@harbor/db'
import { log } from '@harbor/log'
import { readUpload } from '@harbor/storage'

const CHECK_MS = 60_000
/** Rows embedded per shop and table per run; a backlog catches up a little every minute. */
const BATCH = 100
/** Older messages are not embedded, so turning this on does not cost a call for years of history. */
const LOOKBACK_MS = 180 * 24 * 60 * 60_000

/** Rows whose embedding is missing or was made by another model than the shop's current one. */
const stale = (
  column: typeof messages.embeddingModel | typeof knowledgeChunks.embeddingModel | typeof products.embeddingModel,
  model: string,
) => or(isNull(column), ne(column, model))

/** Product photos described per shop and run: one photo-model call each, so a big catalogue catches up slowly. */
const PHOTOS_PER_RUN = 10

/**
 * Describes the first photo of products whose photo is new or changed, once, with the shop's photo model: what it
 * shows joins the text search embeds, so a customer's photo finds products that look like it. Nothing when the shop
 * has no photo model, or is paused at its AI limit (readPhoto then reads nothing).
 */
async function describePhotos(db: Db) {
  const waiting = await db
    .select({ id: products.id, image: sql<string>`${products.images}[1]` })
    .from(products)
    .where(
      and(
        eq(products.active, true),
        sql`cardinality(${products.images}) > 0`,
        sql`${products.looksOf} is distinct from ${products.images}[1]`,
      ),
    )
    .limit(PHOTOS_PER_RUN)
  for (const p of waiting) {
    const file = await readUpload(p.image).catch(() => undefined)
    if (!file) {
      await db.update(products).set({ looksOf: p.image }).where(eq(products.id, p.id))
      continue
    }
    const read = await readPhoto(db, file)
    // No photo model (or paused): leave the rest for a later run.
    if (!read) return
    await db.update(products).set({ looks: read.caption, looksOf: p.image }).where(eq(products.id, p.id))
  }
}

/** Embeds a shop's new or changed messages, knowledge passages and products with its embedding model. */
async function embedShop(db: Db) {
  await describePhotos(db).catch((err) => log.warn('[embeddings] photos not described', err))
  const embedder = embedderFor(await getAiSettingsCached(db))
  // At a pausing monthly limit, new rows wait; search falls back to words for them meanwhile.
  if (!embedder || (await aiLimitCached(db)).paused) return
  const pending = await db
    .select({ id: messages.id, content: messages.content })
    .from(messages)
    .where(
      and(
        stale(messages.embeddingModel, embedder.id),
        eq(messages.isPrivate, false),
        ne(messages.senderType, 'system'),
        sql`length(${messages.content}) >= 3`,
        gt(messages.createdAt, new Date(Date.now() - LOOKBACK_MS)),
      ),
    )
    .orderBy(desc(messages.createdAt))
    .limit(BATCH)
  const chunks = await db
    .select({ id: knowledgeChunks.id, content: knowledgeChunks.content })
    .from(knowledgeChunks)
    .where(stale(knowledgeChunks.embeddingModel, embedder.id))
    .limit(BATCH)
  // Products whose name, kind, description or options changed since they were embedded, or never were.
  const changed = await db
    .select({ id: products.id, text: productSearchText })
    .from(products)
    .where(
      and(
        eq(products.active, true),
        or(
          stale(products.embeddingModel, embedder.id),
          sql`${products.embeddedText} is distinct from ${productSearchText}`,
        ),
      ),
    )
    .limit(BATCH)
  if (changed.length) {
    const vectors = await embedWith(
      embedder,
      changed.map((r) => r.text),
      'search-indexing',
    )
    await db.transaction(async (tx) => {
      for (const [i, row] of changed.entries()) {
        const embedding = vectors[i]
        if (embedding)
          await tx
            .update(products)
            .set({ embedding, embeddingModel: embedder.id, embeddedText: row.text })
            .where(eq(products.id, row.id))
      }
    })
  }
  for (const [table, rows] of [
    [messages, pending],
    [knowledgeChunks, chunks],
  ] as const) {
    if (rows.length === 0) continue
    const vectors = await embedWith(
      embedder,
      rows.map((r) => r.content),
      'search-indexing',
    )
    await db.transaction(async (tx) => {
      for (const [i, row] of rows.entries()) {
        const embedding = vectors[i]
        if (embedding) {
          await tx.update(table).set({ embedding, embeddingModel: embedder.id }).where(eq(table.id, row.id))
        }
      }
    })
  }
}

/** Keeps every shop's search by meaning up to date. A shop whose provider fails is retried next minute. */
export async function runEmbeddings(db: Db) {
  for (const shop of await db.select({ id: organizations.id }).from(organizations)) {
    await inShop(shop.id, () => embedShop(db)).catch((err) =>
      log.error('[embeddings] failed', { shopId: shop.id, error: err }),
    )
  }
}

export function startEmbeddings(db: Db) {
  let running = false
  const timer = setInterval(async () => {
    if (running) return
    running = true
    await runEmbeddings(db).catch((err) => log.error('[embeddings] run failed', err))
    running = false
  }, CHECK_MS)
  return () => clearInterval(timer)
}
