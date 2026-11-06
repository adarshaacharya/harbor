/**
 * Undo eval: one batch of price changes goes back with one Undo; a field changed since (a sale took stock) is left
 * alone and named; Redo puts the batch back; one line of a product's history undoes only that line; the shop page
 * intro goes back; saving the same value records nothing; a batch can't be undone twice.
 *
 * Works on real products in the dev shop and puts every value back afterwards.
 *
 *   pnpm --filter @omni/ai eval:undo
 */
import {
  changeBatch,
  changeLog,
  eq,
  getDb,
  inArray,
  inShop,
  makeChanges,
  productChanges,
  productVariants,
  sql,
  undoChanges,
  workspaceSettings,
} from '@omni/db'
import { recordEval } from '../lib.ts'

const db = getDb()
await migrate()

/** The dev server applies migrations on start; make sure the table is there before testing. */
async function migrate() {
  const { rows } = await db.execute<{ t: string | null }>(sql`select to_regclass('public.change_log')::text as t`)
  if (!rows[0]?.t) throw new Error('change_log is missing: start the server once so migrations apply')
}

// A shop with three variants of products not synced from a store or sheet.
const { rows: found } = await db.execute<{ shop: string; ids: string[] }>(sql`
  select v.shop_id as shop, (array_agg(v.id::text order by v.id))[1:3] as ids
  from product_variants v join products p on p.id = v.product_id
  where p.source_id is null and p.external_id is null
  group by v.shop_id having count(*) >= 3 limit 1`)
const pick = found[0]
if (!pick) throw new Error('The dev shop needs 3 product variants not synced from a store')

await inShop(pick.shop, async () => {
  let passed = 0
  let total = 0
  const check = (label: string, ok: boolean, detail = '') => {
    total++
    if (ok) passed++
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${ok || !detail ? '' : `\n        ${detail.slice(0, 400)}`}`)
  }
  const ids = pick.ids
  const read = async () =>
    db.select().from(productVariants).where(inArray(productVariants.id, ids)).orderBy(productVariants.id)
  const start = await read()
  const [settings] = await db.select({ page: workspaceSettings.shopPage }).from(workspaceSettings)
  const batches: string[] = []
  const by = { userId: null, via: 'ask' as const }

  try {
    console.log('# Undo eval\n')

    // 1. Three prices in one approval, one Undo.
    const prices = await makeChanges(
      db,
      start.map((v) => ({ kind: 'variant' as const, id: v.id, set: { price: v.price + 111 } })),
      by,
    )
    batches.push(prices.batchId)
    check('three price changes are one batch', prices.changed === 3)
    const undone = await undoChanges(db, prices.batchId, null)
    if (undone) batches.push(undone.batchId)
    const back = await read()
    check(
      '...and one Undo puts all three back',
      undone?.undone === 3 && back.every((v, i) => v.price === start[i]?.price),
      JSON.stringify(back.map((v) => v.price)),
    )
    check('...and the batch shows as undone', Boolean((await changeBatch(db, prices.batchId))?.undoneBy))
    check('a batch can’t be undone twice', (await undoChanges(db, prices.batchId, null)) === null)

    // 2. Redo: undoing the undo.
    const redo = undone ? await undoChanges(db, undone.batchId, null) : null
    if (redo) batches.push(redo.batchId)
    const redone = await read()
    check(
      'Redo puts the new prices back, and the first batch can be undone again',
      redone.every((v, i) => v.price === (start[i]?.price ?? 0) + 111) &&
        (await changeBatch(db, prices.batchId))?.undoneBy === null,
    )
    await undoChanges(db, prices.batchId, null)

    // 3. Stock changed, then a sale took one: Undo leaves it and says so.
    const [first] = start
    if (!first) throw new Error('no variant')
    const stock = await makeChanges(db, [{ kind: 'variant', id: first.id, set: { stock: first.stock + 5 } }], by)
    batches.push(stock.batchId)
    await db
      .update(productVariants)
      .set({ stock: first.stock + 4 })
      .where(eq(productVariants.id, first.id))
    const sold = await undoChanges(db, stock.batchId, null)
    if (sold) batches.push(sold.batchId)
    const [after] = await db.select().from(productVariants).where(eq(productVariants.id, first.id))
    check(
      'a field changed since is skipped and named, not overwritten',
      sold?.undone === 0 && sold.skipped.length === 1 && after?.stock === first.stock + 4,
      JSON.stringify(sold),
    )

    // 4. One line of a product's history: only that field goes back.
    const two = await makeChanges(
      db,
      [{ kind: 'variant', id: first.id, set: { price: first.price + 7, label: `${first.label} test` } }],
      { userId: null, via: 'app' },
    )
    batches.push(two.batchId)
    const history = await productChanges(db, first.productId)
    const priceLine = history.find((c) => c.batchId === two.batchId && c.shown.field === 'Price')
    const line = priceLine ? await undoChanges(db, two.batchId, null, [priceLine.id]) : null
    if (line) batches.push(line.batchId)
    const [one] = await db.select().from(productVariants).where(eq(productVariants.id, first.id))
    check(
      'undoing one history line puts back only that field',
      line?.undone === 1 && one?.price === first.price && one?.label === `${first.label} test`,
      JSON.stringify({ line, price: one?.price, label: one?.label }),
    )
    check(
      '...and the history reads in plain words',
      Boolean(priceLine?.shown.option) && /\d/.test(priceLine?.shown.from ?? ''),
      JSON.stringify(priceLine?.shown),
    )

    // 5. The shop page intro.
    const intro = await makeChanges(db, [{ kind: 'shop_page', set: { intro: 'Eval intro' } }], by)
    batches.push(intro.batchId)
    const introBack = await undoChanges(db, intro.batchId, null)
    if (introBack) batches.push(introBack.batchId)
    const [page] = await db.select({ page: workspaceSettings.shopPage }).from(workspaceSettings)
    check('the shop page intro goes back', (page?.page.intro ?? '') === (settings?.page.intro ?? ''))

    // 6. Saving what's already there.
    const same = await makeChanges(db, [{ kind: 'variant', id: first.id, set: { price: first.price } }], by)
    check('saving the same value records nothing', same.changed === 0)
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
  recordEval('undo', 'undo', passed, total)
  console.log(`\n${passed}/${total} passed`)
})
process.exit(0)
