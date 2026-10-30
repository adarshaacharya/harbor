import { createHash } from 'node:crypto'
import {
  and,
  catalogSources,
  catalogSyncRuns,
  type Db,
  decryptSecret,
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
import type { WooStore } from './woocommerce/api.ts'
import { readWooCatalog, readWooProduct, UNTRACKED_IN_STOCK } from './woocommerce/catalog.ts'

type Source = typeof catalogSources.$inferSelect

/** The source's products, whatever it is: a sheet's rows, or a store's catalogue. `rows` stands in for a sheet. */
async function readCatalog(source: Source, rows?: string[][]) {
  if (source.kind === 'woocommerce' && !rows) {
    const store = JSON.parse(decryptSecret(source.credentialsEncrypted)) as WooStore
    const read = await readWooCatalog(store, MAX_SYNC_PRODUCTS)
    const untracked = read.products.some((p) => p.variants.some((v) => v.stock === UNTRACKED_IN_STOCK))
    return {
      products: read.products,
      problems: [
        ...read.problems,
        ...(untracked
          ? [`Stock the store doesn’t count shows as ${UNTRACKED_IN_STOCK} while it’s marked in stock`]
          : []),
      ],
      error: read.products.length === 0 ? 'The store has no published products with a price.' : undefined,
      hasPhotos: true,
      where: 'store',
    }
  }
  const read = readProductRows(rows ?? (await readSourceRows(source)).rows, MAX_SYNC_PRODUCTS)
  return {
    products: read.products,
    problems: read.skipped.map((s) => `Row ${s.row}: ${s.reason.toLowerCase()}`),
    error: read.error,
    hasPhotos: read.found.includes('photo'),
    where: 'sheet',
  }
}

type Product = typeof products.$inferSelect

/**
 * Writes catalogue items into products: matched by key, else by name (products added by hand, or this source's own
 * under an old key), photos fetched when their links changed. `hideRest` hides this source's products not in
 * `items` (a full sync); a single product's update leaves the others alone.
 */
async function applyItems(
  db: Db,
  sourceId: string,
  items: SheetProduct[],
  mine: Product[],
  options: { hasPhotos: boolean; counts: Counts; problems: string[]; hideRest: boolean },
) {
  // Stores match products by their own id; sheets by name.
  const keyOf = (item: SheetProduct) => item.externalId ?? productKey(item.name)
  const byKey = new Map(mine.map((p) => [p.externalId ?? '', p]))
  const keys = items.map(keyOf)
  // The first sync takes over products added by hand with the same name, instead of adding them twice.
  const names = items.map((p) => productKey(p.name))
  const loose = await db
    .select()
    .from(products)
    .where(and(isNull(products.sourceId), inArray(sql`lower(trim(${products.name}))`, names)))
  // Also this source's own products under an old key (after switching from a sheet to a store, say).
  const incoming = new Set(keys)
  const stray = mine.filter((p) => !incoming.has(p.externalId ?? ''))
  const looseByName = new Map([...stray, ...loose].reverse().map((p) => [productKey(p.name), p]))
  const claimed = new Set<string>()

  // What changed, and whose photos need fetching.
  const work = items.flatMap((item) => {
    const key = keyOf(item)
    let current = byKey.get(key)
    if (!current) {
      const byName = looseByName.get(productKey(item.name))
      if (byName && !claimed.has(byName.id)) current = byName
    }
    if (current) claimed.add(current.id)
    const hash = hashOf(item)
    if (current?.sourceId === sourceId && current.syncState?.hash === hash && !current.syncState.removed) {
      options.counts.unchanged++
      return []
    }
    const imageUrls = options.hasPhotos ? item.imageUrls : []
    const refetch = options.hasPhotos && !sameList(imageUrls, current?.syncState?.imageUrls ?? [])
    return [{ item, key, current, hash, imageUrls, refetch }]
  })
  const toFetch = work.filter((w) => w.refetch)
  const fetched = await fetchImages(toFetch.map((w) => w.imageUrls))
  const photos = new Map(toFetch.map((w, i) => [w.key, fetched[i] ?? []]))
  for (const [i, w] of toFetch.entries()) {
    options.counts.photos += fetched[i]?.length ?? 0
    const missed = w.imageUrls.length - (fetched[i]?.length ?? 0)
    if (missed > 0)
      options.problems.push(`${w.item.name}: ${missed} photo link${missed > 1 ? 's' : ''} couldn’t be opened`)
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
        options.counts.updated++
      } else {
        const [created] = await tx.insert(products).values(values).returning({ id: products.id })
        if (!created) throw new Error('product insert failed')
        productId = created.id
        options.counts.added++
      }

      const existing = await tx.select().from(productVariants).where(eq(productVariants.productId, productId))
      const byVariant = new Map(existing.map((v) => [v.externalId ?? variantKey(v), v]))
      // Sizes added by hand, or keyed by an earlier source, match by SKU or label instead of being replaced.
      const incoming = new Set(w.item.variants.map((v) => v.externalId ?? variantKey(v)))
      const byLooseKey = new Map(
        existing.filter((v) => !incoming.has(v.externalId ?? variantKey(v))).map((v) => [variantKey(v), v]),
      )
      const seen = new Set<string>()
      const kept = new Set<string>()
      for (const v of w.item.variants) {
        const key = v.externalId ?? variantKey(v)
        if (seen.has(key)) {
          options.problems.push(`${w.item.name}: “${v.sku ?? v.label}” is listed twice; the first row is used`)
          continue
        }
        seen.add(key)
        const row = { label: v.label, sku: v.sku ?? null, price: v.price, stock: v.stock, externalId: key }
        const loose = byLooseKey.get(variantKey(v))
        const known = byVariant.get(key) ?? (loose && !kept.has(loose.id) ? loose : undefined)
        if (known) {
          kept.add(known.id)
          await tx.update(productVariants).set(row).where(eq(productVariants.id, known.id))
        } else await tx.insert(productVariants).values({ ...row, productId })
      }
      const gone = existing.filter((v) => !kept.has(v.id)).map((v) => v.id)
      if (gone.length) await tx.delete(productVariants).where(inArray(productVariants.id, gone))
    }

    const hide = options.hideRest ? mine.filter((p) => !claimed.has(p.id) && !p.syncState?.removed) : []
    for (const p of hide) {
      await tx
        .update(products)
        .set({ active: false, syncState: { hash: '', imageUrls: [], ...p.syncState, removed: true } })
        .where(eq(products.id, p.id))
    }
    options.counts.hidden = hide.length
  })
}

/** A run still "running" after this long died with its worker; it is closed as failed. */
const STALE_RUN_MS = 15 * 60_000

const hashOf = (p: SheetProduct) => createHash('sha256').update(JSON.stringify(p)).digest('hex').slice(0, 32)
const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i])

type Counts = { added: number; updated: number; unchanged: number; hidden: number; photos: number }

/**
 * Mirrors the shop's Google Sheet or WooCommerce store into its products. Sheet rows match by product name, store
 * products by the store's id (the first sync also takes over products already here with the same name); variants by
 * the store's id, or SKU or label. Products gone from the sheet are hidden,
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
    const read = await readCatalog(source, options.rows)
    problems.push(...read.problems)
    if (read.products.length === 0) return await finish(read.error ?? `No products found in this ${read.where}.`)
    if (read.error) problems.unshift(read.error)
    const hasPhotos = read.hasPhotos

    const mine = await db.select().from(products).where(eq(products.sourceId, sourceId))
    const shown = mine.filter((p) => !p.syncState?.removed).length
    // A sheet that suddenly lost most of its rows is more likely a mistake than a closing-down sale.
    if (trigger === 'schedule' && shown >= 10 && read.products.length < shown / 2) {
      return await finish(
        `The ${read.where} now has ${read.products.length} products, down from ${shown}. If that’s right, press Sync now.`,
      )
    }
    await applyItems(db, sourceId, read.products, mine, { hasPhotos, counts, problems, hideRest: true })
    return await finish(null)
  } catch (err) {
    if (!(err instanceof ConnectorProblem)) console.error('[catalog-sync]', sourceId, err)
    return await finish(err instanceof ConnectorProblem ? err.message : 'The sync failed. It will try again soon.')
  }
}

/**
 * Brings one WooCommerce product up to date, from its webhook or right before an order. A product gone from the
 * store (deleted, unpublished, no price) is hidden. Run inside the shop.
 */
export async function syncWooProduct(db: Db, sourceId: string, wooProductId: string) {
  const [source] = await db.select().from(catalogSources).where(eq(catalogSources.id, sourceId))
  if (source?.kind !== 'woocommerce' || !source.enabled) return
  const store = JSON.parse(decryptSecret(source.credentialsEncrypted)) as WooStore
  const { item, problems } = await readWooProduct(store, wooProductId)
  if (!item) {
    const [gone] = await db
      .select()
      .from(products)
      .where(and(eq(products.sourceId, sourceId), eq(products.externalId, wooProductId)))
    if (gone && !gone.syncState?.removed) {
      await db
        .update(products)
        .set({ active: false, syncState: { hash: '', imageUrls: [], ...gone.syncState, removed: true } })
        .where(eq(products.id, gone.id))
    }
    return
  }
  const mine = await db
    .select()
    .from(products)
    .where(
      and(
        eq(products.sourceId, sourceId),
        sql`(${products.externalId} = ${wooProductId} or lower(trim(${products.name})) = ${productKey(item.name)})`,
      ),
    )
  const counts: Counts = { added: 0, updated: 0, unchanged: 0, hidden: 0, photos: 0 }
  await applyItems(db, sourceId, [item], mine, { hasPhotos: true, counts, problems, hideRest: false })
  await db.update(catalogSources).set({ lastSyncAt: new Date() }).where(eq(catalogSources.id, sourceId))
}

/** Stock is asked fresh from the store this close to an order; a slow store falls back to the last sync. */
const LIVE_STOCK_MS = 5000

/**
 * Right before an order is placed or confirmed, re-reads its store products so stock is current. Does nothing
 * without a connected store; a slow or failing store leaves stock as last synced. Run inside the shop.
 */
export async function refreshStoreStock(db: Db, variantIds: string[]) {
  if (variantIds.length === 0) return
  const [source] = await db.select().from(catalogSources).limit(1)
  if (source?.kind !== 'woocommerce' || !source.enabled) return
  const rows = await db
    .selectDistinct({ externalId: products.externalId })
    .from(productVariants)
    .innerJoin(products, eq(products.id, productVariants.productId))
    .where(and(inArray(productVariants.id, variantIds), eq(products.sourceId, source.id)))
  const ids = rows.flatMap((r) => (r.externalId ? [r.externalId] : [])).slice(0, 10)
  const refresh = Promise.all(ids.map((id) => syncWooProduct(db, source.id, id)))
  await Promise.race([refresh, new Promise((resolve) => setTimeout(resolve, LIVE_STOCK_MS))]).catch((err) => {
    if (!(err instanceof ConnectorProblem)) console.error('[live-stock]', err)
  })
}
