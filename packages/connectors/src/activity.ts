import { catalogEvents, type Db } from '@harbor/db'
import { log } from '@harbor/log'

/** One line in the products source's activity feed. Never fails the work it describes. Run inside the shop. */
export async function logCatalogEvent(db: Db, event: typeof catalogEvents.$inferInsert) {
  await db
    .insert(catalogEvents)
    .values({ ...event, changes: (event.changes ?? []).slice(0, 200) })
    .catch((err) => log.error('[catalog-events]', err))
}
