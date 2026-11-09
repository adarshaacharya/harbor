/**
 * Shop data eval (the owner assistant's SQL tool): owner questions whose answers come straight from SQL, asked to the shop assistant. A case
 * passes when every expected number appears in the answer.
 *
 *   pnpm --filter @omni/ai eval:shop-data
 */
import { getDb, inShop, sql } from '@omni/db'
import { askShopAssistant } from '../../src/index.ts'
import { setJobQueue } from '../../src/job-queue.ts'
import { recordEval } from '../lib.ts'

// Nothing is really queued in evals.
setJobQueue({ send: async () => null })

const db = getDb()
const one = async (q: ReturnType<typeof sql>) => (await db.execute<{ v: number | string }>(q)).rows[0]?.v
/**
 * Money adds up in one currency: the one most of the shop's orders use. Other currencies (the dev shop's demo store
 * orders in USD) are reported apart by a good answer, never added in.
 */
const MAIN = sql`(select currency from orders group by currency order by count(*) desc limit 1)`

const CASES: { q: string; expect: () => Promise<(number | string)[]> }[] = [
  {
    q: 'What is the total value of unpaid confirmed orders?',
    expect: async () => [
      Number(
        await one(
          sql`select coalesce(sum(total),0)::float as v from orders where status='confirmed' and payment_status='unpaid' and currency=${MAIN}`,
        ),
      ),
    ],
  },
  {
    q: 'How many orders were cancelled in total?',
    expect: async () => [Number(await one(sql`select count(*)::int as v from orders where status='cancelled'`))],
  },
  {
    q: 'What are my total sales this year, not counting cancelled orders?',
    expect: async () => [
      Number(
        await one(
          sql`select coalesce(sum(total),0)::float as v from orders where status<>'cancelled' and created_at >= date_trunc('year', now()) and currency=${MAIN}`,
        ),
      ),
    ],
  },
  {
    q: 'Which product sold the most units this year, excluding cancelled orders?',
    expect: async () => [
      String(
        await one(
          sql`select oi.product_name as v from order_items oi join orders o on o.id=oi.order_id where o.status<>'cancelled' and o.created_at>=date_trunc('year',now()) group by 1 order by sum(oi.quantity) desc limit 1`,
        ),
      ),
    ],
  },
  {
    q: 'How many units of Cotton Kurta were sold in total, excluding cancelled orders?',
    expect: async () => [
      Number(
        await one(
          sql`select coalesce(sum(oi.quantity),0)::int as v from order_items oi join orders o on o.id=oi.order_id where o.status<>'cancelled' and oi.product_name ilike 'Cotton Kurta%'`,
        ),
      ),
    ],
  },
  {
    q: 'What is the average order value, excluding cancelled orders? Round to the nearest rupee.',
    expect: async () => [
      Math.round(
        Number(
          await one(sql`select avg(total)::float as v from orders where status<>'cancelled' and currency=${MAIN}`),
        ),
      ),
    ],
  },
  {
    q: 'How many different customers have placed at least one order that was not cancelled?',
    expect: async () => [
      Number(await one(sql`select count(distinct contact_id)::int as v from orders where status<>'cancelled'`)),
    ],
  },
  {
    q: 'How many customers placed more than one order (not counting cancelled ones)?',
    expect: async () => [
      Number(
        await one(
          sql`select count(*)::int as v from (select contact_id from orders where status<>'cancelled' group by 1 having count(*)>1) t`,
        ),
      ),
    ],
  },
  {
    q: 'What is the total quantity of stock across all product variants?',
    expect: async () => [Number(await one(sql`select coalesce(sum(stock),0)::int as v from product_variants`))],
  },
  {
    q: 'How many product variants have 5 or fewer in stock?',
    expect: async () => [
      Number(
        await one(
          sql`select count(*)::int as v from product_variants v join products p on p.id = v.product_id where p.active and v.stock <= 5`,
        ),
      ),
    ],
  },
  {
    q: 'How much have I been paid so far (orders marked paid)?',
    expect: async () => [
      Number(
        await one(
          sql`select coalesce(sum(total),0)::float as v from orders where payment_status='paid' and currency=${MAIN}`,
        ),
      ),
    ],
  },
  {
    q: 'How many chats are waiting for the team right now (status pending)?',
    expect: async () => [Number(await one(sql`select count(*)::int as v from conversations where status='pending'`))],
  },
]

/** "54,600", "NPR 54600.00", "9" all match 54600 / 9; names match case-insensitively. */
const hasValue = (text: string, v: number | string) => {
  if (typeof v === 'string') return text.toLowerCase().includes(v.toLowerCase())
  const numbers = (text.replace(/(\d),(?=\d)/g, '$1').match(/\d+(?:\.\d+)?/g) ?? []).map(Number)
  return numbers.some((n) => Math.abs(n - v) < 0.51)
}

const {
  rows: [s],
} = await db.execute<{ id: string; user: string; name: string }>(
  sql`select o.id, m.user_id as "user", u.name from organizations o join members m on m.organization_id = o.id join users u on u.id = m.user_id limit 1`,
)
if (!s) throw new Error('No shop')
await inShop(s.id, async () => {
  let passed = 0
  let sqlUsed = 0
  for (const c of CASES) {
    const want = await c.expect()
    const started = Date.now()
    const r = await askShopAssistant([{ role: 'user', content: c.q }], {
      userId: s.user,
      chat: 'eval',
      userName: s.name,
      role: 'owner',
    })
    const ok = want.every((v) => hasValue(r.text, v))
    if (ok) passed++
    if (r.tools.some((t) => t === 'queryShopData' || t === 'query-shop-data')) sqlUsed++
    console.log(
      `${ok ? '✓' : '✗'} ${c.q}\n    want ${JSON.stringify(want)} · tools ${r.tools.join(', ') || 'none'} · ${Date.now() - started} ms${ok ? '' : `\n    got: ${r.text.replace(/\n/g, ' ').slice(0, 200)}`}`,
    )
  }
  recordEval('shop-data', 'owner questions answered', passed, CASES.length)
  console.log(`\n${passed}/${CASES.length} right · SQL used in ${sqlUsed}`)
})
process.exit(0)
