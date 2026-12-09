import { type ChangeBatch, type ChangeItem, formatMoney, type ShopPage, type UndoResult } from '@harbor/shared'
import { and, desc, eq, inArray, isNull, lt, ne, sql } from 'drizzle-orm'
import { users } from './auth-schema.ts'
import type { Db } from './index.ts'
import { changeLog, products, productVariants, workspaceSettings } from './schema.ts'
import { stockReason } from './stock-moves.ts'
import { currentActor } from './tenant.ts'

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]

/** How long changes can be undone. */
export const KEEP_CHANGES_DAYS = 7

type VariantSet = Partial<{
  price: number
  compareAtPrice: number | null
  stock: number
  label: string
  sku: string | null
}>
type ProductSet = Partial<{
  name: string
  description: string | null
  category: string | null
  active: boolean
  images: string[]
  durationMinutes: number | null
  bookingQuestions: string[]
  preorderDays: number | null
  preorderDeposit: number | null
  optionNames: string[]
}>

/** A change to make: only the fields given; ones already at that value are left alone. */
export type Change =
  | { kind: 'variant'; id: string; set: VariantSet }
  | { kind: 'product'; id: string; set: ProductSet }
  | { kind: 'shop_page'; set: Partial<ShopPage> }

/** `stockReason`: why stock changes, for the stock history ("count", "restock"); else "edit" or "undo". */
type By = {
  userId: string | null
  via: 'ask' | 'app' | 'undo'
  batchId?: string
  stockReason?: string
  stockRef?: string
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
const short = (s: string) => (s.length > 60 ? `${s.slice(0, 57)}…` : s)

const SHOP_PAGE_FIELDS: Record<keyof ShopPage, string> = {
  enabled: 'Page',
  intro: 'Intro',
  featured: 'Shown first',
  hidden: 'Hidden',
  links: 'Links',
}

/** A value as the owner reads it. */
function show(kind: Change['kind'], field: string, value: unknown, currency = ''): string {
  if (kind === 'variant' && field === 'price') return formatMoney(Number(value), currency)
  if (kind === 'variant' && field === 'compareAtPrice')
    return value == null ? 'Not on sale' : formatMoney(Number(value), currency)
  if (kind === 'product' && field === 'active') return value ? 'On' : 'Off'
  if (kind === 'product' && field === 'durationMinutes') return value ? `${value} min` : 'Not bookable'
  if (kind === 'shop_page' && field === 'enabled') return value ? 'On' : 'Off'
  if (Array.isArray(value)) {
    const noun =
      field === 'images' ? 'photo' : field === 'bookingQuestions' ? 'question' : field === 'links' ? 'link' : 'product'
    return `${value.length} ${noun}${value.length === 1 ? '' : 's'}`
  }
  if (value === null || value === undefined || value === '') return 'None'
  return short(String(value))
}

const FIELD_NAMES: Record<string, string> = {
  price: 'Price',
  compareAtPrice: 'Was',
  stock: 'Stock',
  label: 'Option',
  sku: 'SKU',
  name: 'Name',
  description: 'Description',
  category: 'Category',
  active: 'Sold',
  images: 'Photos',
  durationMinutes: 'Booking length',
  preorderDays: 'Pre-order',
  preorderDeposit: 'Pre-order deposit',
  optionNames: 'Options',
  bookingQuestions: 'Asked before booking',
}

/**
 * Makes the changes and records each field's before and after as one batch, so the batch can be undone. Returns
 * the batch and how many fields changed (none: nothing recorded).
 */
export async function makeChanges(db: Db | Tx, changes: Change[], by: By) {
  const batchId = by.batchId ?? crypto.randomUUID()
  const changed = await db.transaction(async (tx) => {
    await stockReason(tx, by.stockReason ?? (by.via === 'undo' ? 'undo' : 'edit'), by.stockRef)
    const log: (typeof changeLog.$inferInsert)[] = []
    const record = (
      kind: Change['kind'],
      targetId: string | null,
      productId: string | null,
      name: string,
      field: string,
      before: unknown,
      after: unknown,
      currency?: string,
      option?: string,
    ) =>
      log.push({
        batchId,
        kind,
        targetId,
        productId,
        field,
        before: before ?? null,
        after: after ?? null,
        shown: {
          name,
          ...(option ? { option } : {}),
          field: kind === 'shop_page' ? SHOP_PAGE_FIELDS[field as keyof ShopPage] : (FIELD_NAMES[field] ?? field),
          from: show(kind, field, before, currency),
          to: show(kind, field, after, currency),
        },
        userId: by.userId,
        via: by.via,
        reason: by.via === 'ask' ? (currentActor()?.reason?.slice(0, 500) ?? null) : null,
      })

    for (const change of changes) {
      if (change.kind === 'variant') {
        const [row] = await tx
          .select({ v: productVariants, name: products.name, currency: products.currency })
          .from(productVariants)
          .innerJoin(products, eq(products.id, productVariants.productId))
          .where(eq(productVariants.id, change.id))
          .for('update', { of: productVariants })
        if (!row) continue
        const set = Object.fromEntries(
          Object.entries(change.set).filter(([f, to]) => to !== undefined && !same(row.v[f as keyof VariantSet], to)),
        ) as VariantSet
        if (!Object.keys(set).length) continue
        await tx.update(productVariants).set(set).where(eq(productVariants.id, change.id))
        for (const [f, to] of Object.entries(set))
          record(
            'variant',
            change.id,
            row.v.productId,
            `${row.name} (${row.v.label})`,
            f,
            row.v[f as keyof VariantSet],
            to,
            row.currency,
            row.v.label,
          )
      } else if (change.kind === 'product') {
        const [row] = await tx.select().from(products).where(eq(products.id, change.id)).for('update')
        if (!row) continue
        const set = Object.fromEntries(
          Object.entries(change.set).filter(([f, to]) => to !== undefined && !same(row[f as keyof ProductSet], to)),
        ) as ProductSet
        if (!Object.keys(set).length) continue
        await tx.update(products).set(set).where(eq(products.id, change.id))
        for (const [f, to] of Object.entries(set))
          record('product', change.id, change.id, row.name, f, row[f as keyof ProductSet], to)
      } else {
        const [row] = await tx.select({ page: workspaceSettings.shopPage }).from(workspaceSettings).for('update')
        if (!row) continue
        const fields = Object.entries(change.set).filter(
          ([f, to]) => to !== undefined && !same(row.page[f as keyof ShopPage], to),
        )
        if (!fields.length) continue
        await tx.update(workspaceSettings).set({ shopPage: { ...row.page, ...Object.fromEntries(fields) } })
        for (const [f, to] of fields) record('shop_page', null, null, 'Shop page', f, row.page[f as keyof ShopPage], to)
      }
    }
    if (log.length) await tx.insert(changeLog).values(log)
    return log.length
  })
  return { batchId, changed }
}

/** A field's value now, to check nothing changed it since. */
async function valueNow(tx: Tx, row: typeof changeLog.$inferSelect): Promise<unknown> {
  if (row.kind === 'variant' && row.targetId) {
    const [v] = await tx.select().from(productVariants).where(eq(productVariants.id, row.targetId))
    return v ? v[row.field as keyof typeof v] : undefined
  }
  if (row.kind === 'product' && row.targetId) {
    const [p] = await tx.select().from(products).where(eq(products.id, row.targetId))
    return p ? p[row.field as keyof typeof p] : undefined
  }
  const [s] = await tx.select({ page: workspaceSettings.shopPage }).from(workspaceSettings)
  return s?.page[row.field as keyof ShopPage]
}

/**
 * Puts a batch back as it was. A field something else changed since (a sale took stock) is left as it is and
 * named in `skipped`. Undoing an undo is Redo. Null when the batch is gone, or already undone.
 */
export async function undoChanges(
  db: Db,
  batchId: string,
  userId: string | null,
  /** Only these fields of the batch (one line of a product's history); all of them when left out. */
  ids?: string[],
): Promise<UndoResult | null> {
  return db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(changeLog)
      .where(
        and(
          eq(changeLog.batchId, batchId),
          isNull(changeLog.undoneBy),
          ids?.length ? inArray(changeLog.id, ids) : undefined,
        ),
      )
      .for('update')
    if (!rows.length) return null
    const back: Change[] = []
    const skipped: string[] = []
    for (const row of rows) {
      const now = await valueNow(tx, row)
      if (now === undefined || !same(now, row.after)) {
        skipped.push(`${row.shown.name}: ${row.shown.field.toLowerCase()}`)
        continue
      }
      const set = { [row.field]: row.before }
      back.push(
        row.kind === 'shop_page'
          ? { kind: 'shop_page', set }
          : ({ kind: row.kind, id: row.targetId as string, set } as Change),
      )
    }
    const undo = await makeChanges(tx, back, { userId, via: 'undo' })
    await tx
      .update(changeLog)
      .set({ undoneBy: undo.batchId })
      .where(
        inArray(
          changeLog.id,
          rows.map((r) => r.id),
        ),
      )
    // This batch undid another: that one is back in place, so it can be undone again.
    await tx.update(changeLog).set({ undoneBy: null }).where(eq(changeLog.undoneBy, batchId))
    return { batchId: undo.batchId, undone: undo.changed, skipped }
  })
}

/** A batch for its card: how many fields it changed, and the batch that undid it, if it's undone. */
export async function changeBatch(db: Db, batchId: string): Promise<ChangeBatch | null> {
  const rows = await db.select({ undoneBy: changeLog.undoneBy }).from(changeLog).where(eq(changeLog.batchId, batchId))
  if (!rows.length) return null
  return { batchId, changes: rows.length, undoneBy: rows[0]?.undoneBy ?? null }
}

const itemFields = {
  id: changeLog.id,
  batchId: changeLog.batchId,
  kind: changeLog.kind,
  shown: changeLog.shown,
  via: changeLog.via,
  undoneBy: changeLog.undoneBy,
  by: users.name,
  at: changeLog.createdAt,
}

const toItem = (r: { at: Date } & Omit<ChangeItem, 'at'>): ChangeItem => ({ ...r, at: r.at.toISOString() })

/** A product's changes (its own and its options'), newest first; undos show as the change they undid. */
export async function productChanges(db: Db, productId: string): Promise<ChangeItem[]> {
  const rows = await db
    .select(itemFields)
    .from(changeLog)
    .leftJoin(users, eq(users.id, changeLog.userId))
    .where(and(eq(changeLog.productId, productId), ne(changeLog.via, 'undo')))
    .orderBy(desc(changeLog.createdAt))
    .limit(50)
  return rows.map(toItem)
}

/** Drops changes too old to undo. */
export async function dropOldChanges(db: Db) {
  await db.delete(changeLog).where(lt(changeLog.createdAt, sql`now() - make_interval(days => ${KEEP_CHANGES_DAYS})`))
}
