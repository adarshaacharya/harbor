import { createHash } from 'node:crypto'
import {
  and,
  catalogSources,
  catalogSyncRuns,
  type Db,
  eq,
  getWorkspace,
  inArray,
  isNull,
  lt,
  products,
  productVariants,
  sql,
} from '@omni/db'
import { MAX_SYNC_PRODUCTS, productKey, readProductRows, type SheetProduct, variantKey } from '@omni/shared'
import { ConnectorProblem } from './errors.ts'
import { readSourceRows } from './google-sheets/read.ts'
import { fetchImages } from './images.ts'

/** A run still "running" after this long died with its worker; it is closed as failed. */
const STALE_RUN_MS = 15 * 60_000

const hashOf = (p: SheetProduct) => createHash('sha256').update(JSON.stringify(p)).digest('hex').slice(0, 32)
const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i])

type Counts = { added: number; updated: number; unchanged: number; hidden: number; photos: number }

/**
 * Mirrors the shop's Google Sheet into its products. Rows are matched by product name (the first sync also takes over
 * products already here with the same name), variants by SKU or label. Products gone from the sheet are hidden,
 * not deleted, since orders point at them, and come back if their row does. Run inside the shop (`inShop`).
 *
 * `rows` replaces reading the sheet, for evals.
 */
export async function syncCatalog(
  db: Db,
  sourceId: string,
  trigger: 'schedule' | 'manual',
  options: { rows?: string[][] } = {},
) {
  const [source] = await db.select().from(catalogSources).where(eq(catalogSources.id, sourceId))
  if (!source) return null
  await db
    .update(catalogSyncRuns)
    .set({ status: 'failed', error: 'Stopped before it finished', finishedAt: new Date() })
    .where(
      and(
        eq(catalogSyncRuns.sourceId, sourceId),
        eq(catalogSyncRuns.status, 'running'),
        lt(catalogSyncRuns.startedAt, new Date(Date.now() - STALE_RUN_MS)),
      ),
    )
  // One sync per sheet at a time, even if the queue hands out a second job.
  const [busy] = await db
    .select({ id: catalogSyncRuns.id })
    .from(catalogSyncRuns)
    .where(and(eq(catalogSyncRuns.sourceId, sourceId), eq(catalogSyncRuns.status, 'running')))
    .limit(1)
  if (busy) return null
  const [run] = await db.insert(catalogSyncRuns).values({ sourceId, trigger }).returning()
  if (!run) throw new Error('sync run insert failed')
  const counts: Counts = { added: 0, updated: 0, unchanged: 0, hidden: 0, photos: 0 }
  const problems: string[] = []

  const finish = async (error: string | null) => {
    const finishedAt = new Date()
    await db
      .update(catalogSyncRuns)
      .set({ status: error ? 'failed' : 'ok', counts, problems: problems.slice(0, 50), error, finishedAt })
      .where(eq(catalogSyncRuns.id, run.id))
    await db
      .update(catalogSources)
      .set({ lastSyncAt: finishedAt, lastError: error })
      .where(eq(catalogSources.id, sourceId))
    return { status: error ? ('failed' as const) : ('ok' as const), counts, problems, error }
  }

  try {
    if (!options.rows && !source.externalId) return await finish('Pick a sheet first.')
    const read = readProductRows(options.rows ?? (await readSourceRows(source)).rows, MAX_SYNC_PRODUCTS)
    for (const s of read.skipped) problems.push(`Row ${s.row}: ${s.reason.toLowerCase()}`)
    if (read.products.length === 0) return await finish(read.error ?? 'No products found in this sheet.')
    if (read.error) problems.unshift(read.error)
    const hasPhotos = read.found.includes('photo')

    const mine = await db.select().from(products).where(eq(products.sourceId, sourceId))
    const shown = mine.filter((p) => !p.syncState?.removed).length
    // A sheet that suddenly lost most of its rows is more likely a mistake than a closing-down sale.
    if (trigger === 'schedule' && shown >= 10 && read.products.length < shown / 2) {
      return await finish(
        `The sheet now has ${read.products.length} products, down from ${shown}. If that’s right, press Sync now.`,
      )
    }
    const byKey = new Map(mine.map((p) => [p.externalId ?? '', p]))
    const keys = read.products.map((p) => productKey(p.name))
    // The first sync takes over products added by hand with the same name, instead of adding them twice.
    const loose = await db
      .select()
      .from(products)
      .where(and(isNull(products.sourceId), inArray(sql`lower(trim(${products.name}))`, keys)))
    for (const p of loose) {
      const key = productKey(p.name)
      if (!byKey.has(key)) byKey.set(key, p)
    }

    // What changed, and whose photos need fetching.
    const work = read.products.flatMap((item) => {
      const key = productKey(item.name)
      const current = byKey.get(key)
      const hash = hashOf(item)
      if (current?.sourceId === sourceId && current.syncState?.hash === hash && !current.syncState.removed) {
        counts.unchanged++
        return []
      }
      const imageUrls = hasPhotos ? item.imageUrls : []
      const refetch = hasPhotos && !sameList(imageUrls, current?.syncState?.imageUrls ?? [])
      return [{ item, key, current, hash, imageUrls, refetch }]
    })
    const toFetch = work.filter((w) => w.refetch)
    const fetched = await fetchImages(toFetch.map((w) => w.imageUrls))
    const photos = new Map(toFetch.map((w, i) => [w.key, fetched[i] ?? []]))
    for (const [i, w] of toFetch.entries()) {
      counts.photos += fetched[i]?.length ?? 0
      const missed = w.imageUrls.length - (fetched[i]?.length ?? 0)
      if (missed > 0) problems.push(`${w.item.name}: ${missed} photo link${missed > 1 ? 's' : ''} couldn’t be opened`)
    }

    const { currency } = await getWorkspace(db)
    await db.transaction(async (tx) => {
      for (const w of work) {
        const values = {
          name: w.item.name,
          description: w.item.description ?? null,
          category: w.item.category ?? null,
          currency,
          sourceId,
          externalId: w.key,
          syncState: { hash: w.hash, imageUrls: w.imageUrls },
          ...(w.refetch ? { images: photos.get(w.key) ?? [] } : {}),
        }
        let productId: string
        if (w.current) {
          productId = w.current.id
          await tx
            .update(products)
            .set({ ...values, ...(w.current.syncState?.removed ? { active: true } : {}) })
            .where(eq(products.id, productId))
          counts.updated++
        } else {
          const [created] = await tx.insert(products).values(values).returning({ id: products.id })
          if (!created) throw new Error('product insert failed')
          productId = created.id
          counts.added++
        }

        const existing = await tx.select().from(productVariants).where(eq(productVariants.productId, productId))
        const byVariant = new Map(existing.map((v) => [v.externalId ?? variantKey(v), v]))
        const seen = new Set<string>()
        for (const v of w.item.variants) {
          const key = variantKey(v)
          if (seen.has(key)) {
            problems.push(`${w.item.name}: “${v.sku ?? v.label}” is listed twice; the first row is used`)
            continue
          }
          seen.add(key)
          const row = { label: v.label, sku: v.sku ?? null, price: v.price, stock: v.stock, externalId: key }
          const known = byVariant.get(key)
          if (known) await tx.update(productVariants).set(row).where(eq(productVariants.id, known.id))
          else await tx.insert(productVariants).values({ ...row, productId })
        }
        const gone = existing.filter((v) => !seen.has(v.externalId ?? variantKey(v))).map((v) => v.id)
        if (gone.length) await tx.delete(productVariants).where(inArray(productVariants.id, gone))
      }

      const inSheet = new Set(keys)
      const hide = mine.filter((p) => !inSheet.has(p.externalId ?? '') && !p.syncState?.removed)
      for (const p of hide) {
        await tx
          .update(products)
          .set({ active: false, syncState: { hash: '', imageUrls: [], ...p.syncState, removed: true } })
          .where(eq(products.id, p.id))
      }
      counts.hidden = hide.length
    })
    return await finish(null)
  } catch (err) {
    if (!(err instanceof ConnectorProblem)) console.error('[catalog-sync]', sourceId, err)
    return await finish(err instanceof ConnectorProblem ? err.message : 'The sync failed. It will try again soon.')
  }
}
