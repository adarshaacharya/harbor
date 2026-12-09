/**
 * When tests rerun after the owner's edits. Ways it could go wrong: they run while it's off (costing AI the owner
 * didn't agree to); they run mid-edit instead of once the edits settle; the same edits run them again and again; they
 * run with no tests to run. No AI is called: only whether a run is due.
 */
import { aiSettings, changeLog, eq, getDb, inArray, products, testChats } from '@harbor/db'
import { expect, it } from 'vitest'
import { testsAfterEditsDue } from '../src/index.ts'
import { inDevShop } from './shop.ts'

const MIN = 60_000

it('reruns only when on, once edits settle, and once per batch of edits', () =>
  inDevShop(async () => {
    const db = getDb()
    const [saved] = await db
      .select({ on: aiSettings.testsAfterEdits, at: aiSettings.testsAfterEditsAt })
      .from(aiSettings)
    const [product] = await db.select({ id: products.id }).from(products).limit(1)
    if (!product) throw new Error('The dev shop needs a product')
    const [test] = await db
      .insert(testChats)
      .values({ name: 'Test after edits', chat: [{ role: 'user', content: 'Hi' }], expect: 'Says hello' })
      .returning({ id: testChats.id })
    const edited = new Date(Date.now() - 15 * MIN)
    const [edit] = await db
      .insert(changeLog)
      .values({
        batchId: crypto.randomUUID(),
        kind: 'product',
        productId: product.id,
        field: 'name',
        before: 'a',
        after: 'b',
        shown: { name: 'Test product', field: 'Name', from: 'a', to: 'b' },
        via: 'app',
        createdAt: edited,
      })
      .returning({ id: changeLog.id })
    try {
      await db.update(aiSettings).set({ testsAfterEdits: false, testsAfterEditsAt: null })
      expect(await testsAfterEditsDue(db)).toBe(false)

      await db.update(aiSettings).set({ testsAfterEdits: true, testsAfterEditsAt: new Date(Date.now() - 60 * MIN) })
      // Asked an hour on, when every edit has settled: other edits in the dev shop (a browser test's) may be minutes old.
      expect(await testsAfterEditsDue(db, new Date(Date.now() + 60 * MIN))).toBe(true)
      // Still settling: 5 minutes after the edit.
      expect(await testsAfterEditsDue(db, new Date(edited.getTime() + 5 * MIN))).toBe(false)
      // Already ran for these edits.
      await db.update(aiSettings).set({ testsAfterEditsAt: new Date() })
      expect(await testsAfterEditsDue(db)).toBe(false)
    } finally {
      if (edit) await db.delete(changeLog).where(eq(changeLog.id, edit.id))
      if (test) await db.delete(testChats).where(inArray(testChats.id, [test.id]))
      await db.update(aiSettings).set({ testsAfterEdits: saved?.on ?? false, testsAfterEditsAt: saved?.at ?? null })
    }
  }))
