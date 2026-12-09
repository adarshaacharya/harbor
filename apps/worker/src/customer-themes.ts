import { groupCustomerThemes } from '@harbor/ai'
import { aiLimitCached, type Db, inShop, organizations } from '@harbor/db'
import { log } from '@harbor/log'

/**
 * In every shop with AI left in its budget: last day's chats grouped into what customers talked about, for Today.
 * Part of the daily upkeep; one shop failing (no model set up, a provider error) never stops the others.
 */
export async function nightlyCustomerThemes(db: Db) {
  for (const shop of await db.select({ id: organizations.id }).from(organizations)) {
    await inShop(shop.id, async () => {
      if ((await aiLimitCached(db)).paused) return
      await groupCustomerThemes(db)
    }).catch((err) => log.error('[themes] nightly grouping failed', { shopId: shop.id, error: err }))
  }
}
