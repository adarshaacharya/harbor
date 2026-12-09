/**
 * Runs the save-sale-page tool the way an approved card does, without a model: its check (the owner's card, or why
 * it can't be done), then the change. For the browser test of sale pages, on the dev shop only.
 *
 *   npx tsx --env-file=../../.env checks/sale-page.ts '{"title":"…","products":["…"]}'
 */
import { getDb, inShop, sql } from '@harbor/db'
import { salePageTools } from '../src/sale-page-tools.ts'

const input = JSON.parse(process.argv[2] ?? '{}')
const { rows } = await getDb().execute<{ shop_id: string }>(sql`
  select m.organization_id as shop_id from members m join users u on u.id = m.user_id
  where u.email = 'e2e-owner@harbor.test' limit 1`)
const shopId = rows[0]?.shop_id
if (!shopId) throw new Error('Run the browser test setup first: it makes the test owner')

const owner = new Map<string, unknown>([
  ['userId', 'e2e-owner'],
  ['role', 'owner'],
])
const context = { requestContext: { get: (key: string) => owner.get(key) } }
const result = await inShop(shopId, async () => {
  const tool = salePageTools.saveSalePage
  const checked = await tool.check(input)
  if ('error' in checked) return { ok: false, error: checked.error }
  return { card: checked.card, ...((await tool.run(input, context)) as object) }
})
console.log(JSON.stringify(result))
process.exit(0)
