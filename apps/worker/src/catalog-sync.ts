import { findLeftCarts } from '@harbor/connectors'
import {
  and,
  catalogSources,
  type Db,
  eq,
  inShop,
  isNotNull,
  isNull,
  lt,
  or,
  organizations,
  routines,
  sql,
} from '@harbor/db'
import { log } from '@harbor/log'
import { type CatalogSyncJob, QUEUES } from '@harbor/shared'
import type { PgBoss } from 'pg-boss'

const CHECK_MS = 60_000
/** How fresh a sheet's products stay: a change in the sheet reaches the AI within this long. */
const EVERY_MS = 15 * 60_000

/** Queues a sync for every picked sheet not synced in the last 15 minutes. The queue holds one per sheet at a time. */
async function queueDue(db: Db, boss: PgBoss) {
  for (const shop of await db.select({ id: organizations.id }).from(organizations)) {
    await inShop(shop.id, async () => {
      const due = await db
        .select({ id: catalogSources.id })
        .from(catalogSources)
        .where(
          and(
            eq(catalogSources.enabled, true),
            isNotNull(catalogSources.externalId),
            or(isNull(catalogSources.lastSyncAt), lt(catalogSources.lastSyncAt, new Date(Date.now() - EVERY_MS))),
          ),
        )
      for (const source of due) {
        await boss.send(QUEUES.catalogSync, { sourceId: source.id, trigger: 'schedule' } satisfies CatalogSyncJob, {
          singletonKey: source.id,
          retryLimit: 0,
        })
      }
    }).catch((err) => log.error('[catalog-sync] failed', { shopId: shop.id, error: err }))
  }
}

export function startCatalogSync(db: Db, boss: PgBoss) {
  const timer = setInterval(() => {
    queueDue(db, boss).catch((err) => log.error('[catalog-sync] check failed', err))
  }, CHECK_MS)
  return () => clearInterval(timer)
}

/**
 * Every 15 minutes, in shops with a Shopify store and the "Finish your order" routine on: checkouts left unpaid
 * become events for it. Each checkout is recorded once, so a customer gets one reminder, not one per check.
 */
export function startLeftCartChecks(db: Db) {
  const check = async () => {
    for (const shop of await db.select({ id: organizations.id }).from(organizations)) {
      await inShop(shop.id, async () => {
        const [listening] = await db
          .select({ id: routines.id })
          .from(routines)
          .where(and(eq(routines.enabled, true), sql`${routines.trigger}->>'event' = 'checkout.abandoned'`))
          .limit(1)
        if (listening) await findLeftCarts(db)
      }).catch((err) => log.error('[carts] failed', { shopId: shop.id, error: err }))
    }
  }
  const timer = setInterval(() => void check().catch((err) => log.error('[carts] check failed', err)), EVERY_MS)
  return () => clearInterval(timer)
}
