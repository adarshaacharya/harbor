import { fileURLToPath } from 'node:url'
import { env } from '@omni/env'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import * as schema from './schema.ts'
import { scopePoolToShops } from './tenant.ts'

export {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  ilike,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  notInArray,
  or,
  type SQL,
  sql,
} from 'drizzle-orm'
export * from './agents.ts'
export * from './ai.ts'
export * from './ai-activity.ts'
export * from './alerts.ts'
export * from './allow-rules.ts'
export * from './analyst.ts'
export * from './approvals.ts'
export * from './artifacts.ts'
export * from './audience.ts'
export * from './balances.ts'
export * from './bargain.ts'
export * from './bookings.ts'
export * from './catalog.ts'
export * from './changes.ts'
export * from './channels.ts'
export * from './chat-codes.ts'
export * from './chat-links.ts'
export * from './consent.ts'
export * from './contacts.ts'
export * from './corrections.ts'
export * from './customer-fields.ts'
export * from './demand.ts'
export * from './discounts.ts'
export * from './discovery.ts'
export * from './ends.ts'
export * from './gaps.ts'
export * from './giveaways.ts'
export * from './goals.ts'
export * from './insights.ts'
export * from './invoices.ts'
export * from './late-deliveries.ts'
export * from './links.ts'
export * from './market-reports.ts'
export * from './merge-contacts.ts'
export * from './money.ts'
export * from './notifications.ts'
export * from './order-access.ts'
export * from './orders.ts'
export * from './playbooks.ts'
export * from './price-suggestions.ts'
export * from './purchase-orders.ts'
export * from './questions.ts'
export * from './ratings.ts'
export * from './reviews.ts'
export * from './revisions.ts'
export * from './routines.ts'
export * from './routing.ts'
export * from './rule-citation.ts'
export * from './sale-pages.ts'
export * from './schema.ts'
export * from './secrets.ts'
export * from './sending-cap.ts'
export * from './shops.ts'
export * from './stock-moves.ts'
export * from './table-query.ts'
export * from './targets.ts'
export * from './telegram-channels.ts'
export { asActor, currentActor, currentShopId, inShop, requireShopId } from './tenant.ts'
export * from './today.ts'
export * from './trials.ts'
export * from './usage.ts'
export { schema }

export type Db = ReturnType<typeof createDb>

export function createDb(connectionString: string) {
  const pool = new pg.Pool({ connectionString, max: 10 })
  scopePoolToShops(pool)
  return drizzle(pool, { schema, casing: 'snake_case' })
}

let shared: Db | undefined

/** Process-wide database handle, created on first use from DATABASE_URL. */
export function getDb(): Db {
  if (!shared) {
    shared = createDb(env.DATABASE_URL)
  }
  return shared
}

/**
 * Creates extensions and schemas the app relies on, then applies Drizzle migrations.
 * Mastra keeps its own tables in the separate `mastra` schema.
 */
export async function migrateDb(db: Db = getDb()) {
  await db.$client.query('create extension if not exists vector')
  await db.$client.query('create extension if not exists pg_trgm')
  await db.$client.query('create schema if not exists mastra')
  const migrationsFolder = env.MIGRATIONS_DIR ?? fileURLToPath(new URL('../drizzle', import.meta.url))
  await migrate(db, { migrationsFolder })
}
