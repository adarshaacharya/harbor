import { type Db, dropOldChanges, inShop, organizations } from '@omni/db'

/** Once a day, drops changes too old to undo (7 days), shop by shop. */
export function startChangeCleanup(db: Db) {
  const clean = async () => {
    for (const shop of await db.select({ id: organizations.id }).from(organizations)) {
      await inShop(shop.id, () => dropOldChanges(db)).catch((err) =>
        console.error('[changes] clean', shop.id, err instanceof Error ? err.message : err),
      )
    }
  }
  const timer = setInterval(() => void clean(), 86_400_000)
  return () => clearInterval(timer)
}
