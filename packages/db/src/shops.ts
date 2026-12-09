import type { ShopRole, ShopSummary } from '@harbor/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { AnyPgColumn, PgTable } from 'drizzle-orm/pg-core'
import { members, users } from './auth-schema.ts'
import type { Db } from './index.ts'
import { inboxes, organizations } from './schema.ts'

/** The shop a row belongs to. Runs outside any shop, so it can look across all of them. */
export async function shopOf(db: Db, table: PgTable, id: string) {
  const { rows } = await db.execute<{ shop_id: string }>(sql`select shop_id from ${table} where id = ${id}`)
  return rows[0]?.shop_id
}

/**
 * The shop a channel account (WhatsApp number, Page, Instagram account, mailbox, widget) is connected to.
 * An account nobody connected yet goes to the only shop on a single-shop install, as before shops existed.
 */
export async function shopForAccount(db: Db, channel: (typeof inboxes.$inferSelect)['channel'], accountId: string) {
  const [inbox] = await db
    .select({ shopId: inboxes.shopId })
    .from(inboxes)
    .where(and(eq(inboxes.channel, channel), eq(inboxes.externalAccountId, accountId)))
  if (inbox) return inbox.shopId
  const shops = await db.select({ id: organizations.id }).from(organizations).limit(2)
  return shops.length === 1 ? shops[0]?.id : undefined
}

/** Whether a user is on the current shop's team. Users are shared across shops; members say who is where. */
export const isShopMember = (userId: AnyPgColumn = users.id) =>
  sql`exists (select 1 from ${members} m where m.user_id = ${userId} and m.organization_id = current_setting('app.shop_id', true))`

/** The current shop's role for a user column: owner, admin or agent. */
export const shopRole = (userId: AnyPgColumn = users.id) =>
  sql<ShopRole>`(select m.role from ${members} m where m.user_id = ${userId} and m.organization_id = current_setting('app.shop_id', true))`

/** The shops a person belongs to, with their role in each, for the shop switcher. */
export async function listShops(db: Db, userId: string): Promise<ShopSummary[]> {
  return db
    .select({
      id: organizations.id,
      name: organizations.name,
      logo: organizations.logo,
      role: sql<ShopRole>`${members.role}`,
    })
    .from(members)
    .innerJoin(organizations, eq(organizations.id, members.organizationId))
    .where(eq(members.userId, userId))
    .orderBy(organizations.name)
}
