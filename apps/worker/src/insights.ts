import { type Db, gt, inShop, insightsComputedAt, orders, organizations, recomputeInsights } from '@harbor/db'
import { log } from '@harbor/log'

const CHECK_MS = 5 * 60_000
/** Insights are redone at least this often, since stages move with time (a customer becomes at risk). */
const MAX_AGE_MS = 60 * 60_000

/** Redoes a shop's customer insights when its orders changed since last time, or once they are an hour old. */
async function refreshShop(db: Db) {
  const at = await insightsComputedAt(db)
  if (at && Date.now() - at.getTime() < MAX_AGE_MS) {
    const [changed] = await db.select({ id: orders.id }).from(orders).where(gt(orders.updatedAt, at)).limit(1)
    if (!changed) return
  }
  await recomputeInsights(db)
}

export async function runInsights(db: Db) {
  for (const shop of await db.select({ id: organizations.id }).from(organizations)) {
    await inShop(shop.id, () => refreshShop(db)).catch((err) =>
      log.error('[insights] failed', { shopId: shop.id, error: err }),
    )
  }
}

/** Keeps customer insights fresh. Runs once at start, then every five minutes. */
export function startInsights(db: Db) {
  let running = false
  const tick = async () => {
    if (running) return
    running = true
    await runInsights(db).catch((err) => log.error('[insights] run failed', err))
    running = false
  }
  void tick()
  const timer = setInterval(tick, CHECK_MS)
  return () => clearInterval(timer)
}
