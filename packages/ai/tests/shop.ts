import { forgetTemporaryItems, getDb, inShop, sql } from '@harbor/db'

/** The dev database's shop with an AI model set up, else its first shop. */
export async function devShopId() {
  const { rows } = await getDb().execute<{ id: string }>(
    sql`select o.id from organizations o left join ai_settings s on s.shop_id = o.id
        order by (s.model is not null) desc, o.created_at limit 1`,
  )
  const id = rows[0]?.id
  if (!id) throw new Error('No shop in the dev database')
  return id
}

/**
 * Runs a test's body inside the dev shop, as the app runs shop code (row-level security on). Settings the test made
 * and removed again leave no history behind.
 */
export async function inDevShop<T>(fn: () => Promise<T>) {
  const since = new Date()
  return inShop(await devShopId(), async () => {
    try {
      return await fn()
    } finally {
      await forgetTemporaryItems(getDb(), since)
    }
  })
}
