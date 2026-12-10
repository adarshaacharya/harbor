/**
 * A test owner for the browser tests, on the dev database only: signs in with email and password, belongs to the
 * dev shop as an owner. Run again any time; it keeps one. The password is a local test value, never a real one.
 *
 *   npx tsx --env-file=../../.env scripts/e2e-owner.ts
 */
import { accounts, eq, getDb, members, or, sql, users } from '@harbor/db'
import { hashPassword } from 'better-auth/crypto'

export const E2E_EMAIL = 'e2e-owner@harbor.test'
export const E2E_PASSWORD = process.env.E2E_PASSWORD ?? 'e2e-owner-local-only'

const id = 'e2e-owner'
const db = getDb()
const { rows } = await db.execute<{ shop_id: string }>(sql`
  select m.organization_id as shop_id from members m join users u on u.id = m.user_id
  where m.role = 'owner' and u.id <> ${id} and u.email <> ${E2E_EMAIL} order by m.created_at limit 1`)
const shopId = rows[0]?.shop_id
if (!shopId) throw new Error('The dev database needs a shop with an owner')

// By id too: an older run may have saved the owner under an earlier email.
const [found] = await db
  .select({ id: users.id, email: users.email })
  .from(users)
  .where(or(eq(users.id, id), eq(users.email, E2E_EMAIL)))
if (!found) {
  await db.insert(users).values({ id, name: 'Test Owner', email: E2E_EMAIL, emailVerified: true })
} else if (found.email !== E2E_EMAIL) {
  await db.update(users).set({ email: E2E_EMAIL }).where(eq(users.id, found.id))
}
const password = await hashPassword(E2E_PASSWORD)
await db.delete(accounts).where(eq(accounts.userId, found?.id ?? id))
await db.insert(accounts).values({
  id: `${id}-credential`,
  accountId: found?.id ?? id,
  providerId: 'credential',
  userId: found?.id ?? id,
  password,
  updatedAt: new Date(),
})
const [member] = await db
  .select({ id: members.id })
  .from(members)
  .where(eq(members.userId, found?.id ?? id))
if (!member)
  await db.insert(members).values({
    id: `${id}-member`,
    organizationId: shopId,
    userId: found?.id ?? id,
    role: 'owner',
    createdAt: new Date(),
  })
console.log(`Test owner ready: ${E2E_EMAIL}`)
// The e2e setup reads this to keep the test owner in this shop when they have others too.
console.log(`E2E_SHOP=${shopId}`)
process.exit(0)
