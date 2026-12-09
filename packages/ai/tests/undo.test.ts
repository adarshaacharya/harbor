/**
 * Undo: one batch of price changes goes back with one Undo; a field changed since (a sale took stock) is left alone
 * and named; Redo puts the batch back; one line of a product's history undoes only that line; the shop page intro
 * goes back; saving the same value records nothing; a batch can't be undone twice.
 *
 * Works on real products in the dev shop and puts every value back afterwards.
 */
import {
  and,
  changeBatch,
  changeLog,
  eq,
  getDb,
  inArray,
  isNull,
  makeChanges,
  productChanges,
  products,
  productVariants,
  undoChanges,
  workspaceSettings,
} from '@harbor/db'
import { expect, it } from 'vitest'
import { inDevShop } from './shop.ts'

const by = { userId: null, via: 'ask' as const }
type Variant = typeof productVariants.$inferSelect

/**
 * Runs `fn` on three of the dev shop's own variants (not synced from a store or sheet), then puts back their price,
 * stock and label, the shop page, and removes the batches it recorded.
 */
function withVariants(fn: (start: Variant[], batches: string[]) => Promise<void>) {
  return inDevShop(async () => {
    const db = getDb()
    const start = await db
      .select({ v: productVariants })
      .from(productVariants)
      .innerJoin(products, eq(products.id, productVariants.productId))
      .where(and(isNull(products.sourceId), isNull(products.externalId)))
      .orderBy(productVariants.id)
      .limit(3)
      .then((rows) => rows.map((r) => r.v))
    if (start.length < 3) throw new Error('The dev shop needs 3 product variants not synced from a store')
    const [settings] = await db.select({ page: workspaceSettings.shopPage }).from(workspaceSettings)
    const batches: string[] = []
    try {
      await fn(start, batches)
    } finally {
      for (const v of start) {
        await db
          .update(productVariants)
          .set({ price: v.price, stock: v.stock, label: v.label })
          .where(eq(productVariants.id, v.id))
      }
      if (settings) await db.update(workspaceSettings).set({ shopPage: settings.page })
      if (batches.length) await db.delete(changeLog).where(inArray(changeLog.batchId, batches))
    }
  })
}

const read = (ids: string[]) =>
  getDb().select().from(productVariants).where(inArray(productVariants.id, ids)).orderBy(productVariants.id)

it('puts three price changes made in one batch back with one Undo, once', () =>
  withVariants(async (start, batches) => {
    const db = getDb()
    const prices = await makeChanges(
      db,
      start.map((v) => ({ kind: 'variant' as const, id: v.id, set: { price: v.price + 111 } })),
      by,
    )
    batches.push(prices.batchId)
    expect(prices.changed).toBe(3)

    const undone = await undoChanges(db, prices.batchId, null)
    if (undone) batches.push(undone.batchId)
    expect(undone?.undone).toBe(3)
    expect((await read(start.map((v) => v.id))).map((v) => v.price)).toEqual(start.map((v) => v.price))
    expect((await changeBatch(db, prices.batchId))?.undoneBy).toBeTruthy()

    expect(await undoChanges(db, prices.batchId, null)).toBeNull()
  }))

it('puts the batch back with Redo, and the first batch can be undone again', () =>
  withVariants(async (start, batches) => {
    const db = getDb()
    const prices = await makeChanges(
      db,
      start.map((v) => ({ kind: 'variant' as const, id: v.id, set: { price: v.price + 111 } })),
      by,
    )
    batches.push(prices.batchId)
    const undone = await undoChanges(db, prices.batchId, null)
    if (!undone) throw new Error('Undo did nothing')
    batches.push(undone.batchId)

    const redo = await undoChanges(db, undone.batchId, null)
    if (redo) batches.push(redo.batchId)
    expect((await read(start.map((v) => v.id))).map((v) => v.price)).toEqual(start.map((v) => v.price + 111))
    expect((await changeBatch(db, prices.batchId))?.undoneBy).toBeNull()
  }))

it('leaves a field changed since alone and names it', () =>
  withVariants(async ([first], batches) => {
    if (!first) throw new Error('no variant')
    const db = getDb()
    const stock = await makeChanges(db, [{ kind: 'variant', id: first.id, set: { stock: first.stock + 5 } }], by)
    batches.push(stock.batchId)
    // A sale took one since.
    await db
      .update(productVariants)
      .set({ stock: first.stock + 4 })
      .where(eq(productVariants.id, first.id))

    const sold = await undoChanges(db, stock.batchId, null)
    if (sold) batches.push(sold.batchId)
    expect(sold?.undone).toBe(0)
    expect(sold?.skipped).toHaveLength(1)
    const [after] = await db.select().from(productVariants).where(eq(productVariants.id, first.id))
    expect(after?.stock).toBe(first.stock + 4)
  }))

it('undoes only that field from one line of a product’s history, which reads in plain words', () =>
  withVariants(async ([first], batches) => {
    if (!first) throw new Error('no variant')
    const db = getDb()
    const two = await makeChanges(
      db,
      [{ kind: 'variant', id: first.id, set: { price: first.price + 7, label: `${first.label} test` } }],
      { userId: null, via: 'app' },
    )
    batches.push(two.batchId)
    const history = await productChanges(db, first.productId)
    const priceLine = history.find((c) => c.batchId === two.batchId && c.shown.field === 'Price')
    if (!priceLine) throw new Error('No price line in the history')
    expect(priceLine.shown.option).toBeTruthy()
    expect(priceLine.shown.from).toMatch(/\d/)

    const line = await undoChanges(db, two.batchId, null, [priceLine.id])
    if (line) batches.push(line.batchId)
    expect(line?.undone).toBe(1)
    const [one] = await db.select().from(productVariants).where(eq(productVariants.id, first.id))
    expect(one?.price).toBe(first.price)
    expect(one?.label).toBe(`${first.label} test`)
  }))

it('puts the shop page intro back', () =>
  withVariants(async (_, batches) => {
    const db = getDb()
    const [before] = await db.select({ page: workspaceSettings.shopPage }).from(workspaceSettings)
    const intro = await makeChanges(db, [{ kind: 'shop_page', set: { intro: 'Test intro' } }], by)
    batches.push(intro.batchId)
    const back = await undoChanges(db, intro.batchId, null)
    if (back) batches.push(back.batchId)
    const [page] = await db.select({ page: workspaceSettings.shopPage }).from(workspaceSettings)
    expect(page?.page.intro ?? '').toBe(before?.page.intro ?? '')
  }))

it('records nothing when the same value is saved', () =>
  withVariants(async ([first]) => {
    if (!first) throw new Error('no variant')
    const same = await makeChanges(getDb(), [{ kind: 'variant', id: first.id, set: { price: first.price } }], by)
    expect(same.changed).toBe(0)
  }))
