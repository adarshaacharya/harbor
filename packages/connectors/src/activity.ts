import { catalogEvents, type Db } from '@omni/db'

/** One line in the products source's activity feed. Never fails the work it describes. Run inside the shop. */
export async function logCatalogEvent(db: Db, event: typeof catalogEvents.$inferInsert) {
  await db
    .insert(catalogEvents)
    .values({ ...event, changes: (event.changes ?? []).slice(0, 200) })
    .catch((err) => console.error('[catalog-events]', err))
}
