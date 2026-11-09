import { type Db, dropOldChanges, inShop, organizations } from '@omni/db'

/** Drops changes too old to undo (7 days), shop by shop. Part of the daily upkeep. */
export async function cleanOldChanges(db: Db) {
  for (const shop of await db.select({ id: organizations.id }).from(organizations)) {
    await inShop(shop.id, () => dropOldChanges(db)).catch((err) =>
      console.error('[changes] clean', shop.id, err instanceof Error ? err.message : err),
    )
  }
}
