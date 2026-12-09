import { dropOldToolRuns } from '@harbor/ai'
import { type Db, dropOldChanges, inShop, organizations } from '@harbor/db'
import { log } from '@harbor/log'

/**
 * Drops changes too old to undo (7 days) and the AI's done-actions record (30 days), shop by shop. Part of the daily
 * upkeep.
 */
export async function cleanOldChanges(db: Db) {
  for (const shop of await db.select({ id: organizations.id }).from(organizations)) {
    await inShop(shop.id, async () => {
      await dropOldChanges(db)
      await dropOldToolRuns()
    }).catch((err) => log.error('[changes] clean failed', { shopId: shop.id, error: err }))
  }
}
