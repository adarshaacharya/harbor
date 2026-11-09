/**
 * Shop data eval (the owner assistant's SQL tool): owner questions whose answers come straight from SQL, asked to
 * the shop assistant. A Mastra dataset and experiment: the `values-found` gate passes a case when every expected
 * number appears in the answer.
 *
 *   pnpm --filter @omni/ai eval shop-data
 */
import { getDb, inShop, sql } from '@omni/db'
import { askShopAssistant, forgetAssistantChat } from '../../src/index.ts'
import { setJobQueue } from '../../src/job-queue.ts'
import { valuesFoundScorer } from '../../src/scorers.ts'
import { runExperiment, syncDataset } from '../mastra.ts'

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

const {
  rows: [s],
} = await db.execute<{ id: string; user: string; name: string }>(
  sql`select o.id, m.user_id as "user", u.name from organizations o join members m on m.organization_id = o.id join users u on u.id = m.user_id limit 1`,
)
if (!s) throw new Error('No shop')
await inShop(s.id, async () => {
  // The answers come from the shop's data as it is now: a change in the data is a new dataset version.
  const dataset = await syncDataset(
    'shop-data',
    'Owner questions whose answers come straight from SQL',
    await Promise.all(
      CASES.map(async (c, i) => ({ id: `q${i + 1}`, input: c.q, groundTruth: { values: await c.expect() } })),
    ),
  )
  type Answer = { text: string; tools: string[]; ms: number }
  // Each case in its own fresh chat, so no answer leans on an earlier one (Mastra's thread per item).
  const chatOf = (q: string) => `eval:shop-data:${CASES.findIndex((c) => c.q === q) + 1}`
  const run = await runExperiment<string, Answer, { values: (number | string)[] }>({
    eval: 'shop-data',
    label: process.argv[2] ?? 'owner questions answered',
    dataset,
    task: async ({ input }) => {
      const started = Date.now()
      const who = { userId: s.user, chat: chatOf(input), userName: s.name, role: 'owner' }
      try {
        const r = await askShopAssistant([{ role: 'user', content: input }], who)
        return { text: r.text, tools: r.tools, ms: Date.now() - started }
      } finally {
        await forgetAssistantChat(who).catch(() => undefined)
      }
    },
    scorers: [valuesFoundScorer],
    gates: ['values-found'],
    maxConcurrency: 3,
    describe: (a) => `tools ${a.tools.join(', ') || 'none'} · got: ${a.text.replace(/\n/g, ' ').slice(0, 200)}`,
  })
  const sqlUsed = run.results.filter((r) =>
    r.output?.tools.some((t) => t === 'queryShopData' || t === 'query-shop-data'),
  )
  console.log(`SQL used in ${sqlUsed.length} of ${run.results.length}`)
})
process.exit(0)
