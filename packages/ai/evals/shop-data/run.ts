/**
 * Shop data eval (the owner assistant's SQL tool): owner questions whose answers come straight from SQL. A Mastra
 * dataset whose experiments run the registered `shop-assistant` agent, each case asked by the shop's owner (its
 * request context) in a fresh chat; the `values-found` gate passes a case when every expected number appears in
 * the answer. The same run starts from Studio: open the `shop-data` dataset, Run Experiment.
 *
 *   pnpm --filter @harbor/ai eval shop-data           all questions
 *   pnpm --filter @harbor/ai eval shop-data q1 q4     only these (cheap check of a change)
 */
import { getDb, inShop, needsYou, sql } from '@harbor/db'
import { z } from 'zod'
import { setJobQueue } from '../../src/job-queue.ts'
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

/** Each case's expected values, worked out for the person asking (`user`) where that matters. */
const CASES: { q: string; expect: (user: string) => Promise<(number | string)[]> }[] = [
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
  {
    // The same list Home and the nav badge count, so the numbers match.
    q: 'How many things need me right now?',
    expect: async (user) => [(await needsYou(db, { userId: user })).length],
  },
]

const {
  rows: [s],
} = await db.execute<{ id: string; user: string; name: string }>(
  sql`select o.id, m.user_id as "user", u.name from organizations o join members m on m.organization_id = o.id join users u on u.id = m.user_id limit 1`,
)
if (!s) throw new Error('No shop')
await inShop(s.id, async () => {
  // Who asks, as the app sets it for the owner's own chat.
  const owner = { userId: s.user, userName: s.name, role: 'owner', agentKey: 'assistant' }
  // The answers come from the shop's data as it is now: a change in the data is a new dataset version.
  const dataset = await syncDataset(
    'shop-data',
    'Owner questions whose answers come straight from SQL',
    await Promise.all(
      CASES.map(async (c, i) => ({
        id: `q${i + 1}`,
        input: c.q,
        groundTruth: { values: await c.expect(s.user) },
        requestContext: owner,
      })),
    ),
    {
      targetType: 'agent',
      targetIds: ['shop-assistant'],
      scorerIds: ['values-found'],
      inputSchema: z.string(),
      groundTruthSchema: z.object({ values: z.array(z.union([z.number(), z.string()])) }),
    },
  )
  await runExperiment<string, { text?: string }, { values: (number | string)[] }>({
    eval: 'shop-data',
    label: 'owner questions answered',
    cases: process.argv.slice(2),
    dataset,
    target: { type: 'agent', id: 'shop-assistant' },
    scorers: ['values-found'],
    gates: ['values-found'],
    maxConcurrency: 3,
    describe: (a) => `got: ${(a.text ?? '').replace(/\n/g, ' ').slice(0, 200)}`,
  })
})
process.exit(0)
