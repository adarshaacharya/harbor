import { runTestsAfterEdits, testsAfterEditsDue } from '@harbor/ai'
import { type Db, inShop, organizations } from '@harbor/db'
import { log } from '@harbor/log'

/**
 * In each shop that turned it on: its test chats rerun once the owner's latest edits (prices, products, skills,
 * knowledge) have settled. A test that broke shows on Today. Part of the frequent checks.
 */
export async function testsAfterEdits(db: Db) {
  for (const shop of await db.select({ id: organizations.id }).from(organizations)) {
    await inShop(shop.id, async () => {
      if (await testsAfterEditsDue(db)) await runTestsAfterEdits(db)
    }).catch((err) => log.error('[tests] after edits failed', { shopId: shop.id, error: err }))
  }
}
