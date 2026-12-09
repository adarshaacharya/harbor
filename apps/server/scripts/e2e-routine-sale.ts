/**
 * For the browser test of a routine's sales, on the dev shop only: a follow-up from a routine that messaged a
 * customer an hour ago (`seed <routineId> <contactId>`), or removes it again (`clean <goalId>`).
 *
 *   npx tsx --env-file=../../.env scripts/e2e-routine-sale.ts seed <routineId> <contactId>
 */
import { eq, getDb, goalEvents, goals, inShop, sql } from '@harbor/db'

const [action, a, b] = process.argv.slice(2)
const db = getDb()
const { rows } = await db.execute<{ shop_id: string }>(sql`
  select m.organization_id as shop_id from members m join users u on u.id = m.user_id
  where u.email = 'e2e-owner@harbor.test' limit 1`)
const shopId = rows[0]?.shop_id
if (!shopId) throw new Error('Run the browser test setup first')

await inShop(shopId, async () => {
  if (action === 'seed' && a && b) {
    const hourAgo = new Date(Date.now() - 3600_000)
    const [goal] = await db
      .insert(goals)
      .values({
        kind: 'custom',
        objective: 'E2E: come back and buy again',
        routineId: a,
        contactId: b,
        status: 'done',
        completedAt: hourAgo,
        createdBy: 'ai',
        createdAt: hourAgo,
      })
      .returning({ id: goals.id })
    if (!goal) throw new Error('Goal not saved')
    await db.insert(goalEvents).values({ goalId: goal.id, kind: 'messaged', detail: 'E2E message', createdAt: hourAgo })
    console.log(JSON.stringify({ goalId: goal.id }))
  } else if (action === 'clean' && a) {
    await db.delete(goals).where(eq(goals.id, a))
    console.log('{}')
  } else throw new Error('Use: seed <routineId> <contactId> | clean <goalId>')
})
process.exit(0)
