/**
 * Owner follow-ups eval: the owner asks something, then a follow-up that needs what the first answer found ("set that
 * one to 7", "cancel the second one"). It measures whether the assistant still gets the follow-up right, and what the
 * follow-up costs in input tokens. Mastra's multi-turn evals (`runEvals` with `turns`): both turns on one thread of
 * the registered `shop-assistant`, asked as the owner, and a gate on the follow-up only. Cards wait for an OK that
 * never comes, so the shop is unchanged. Run it before and after a change to what earlier turns keep in the prompt.
 *
 *   pnpm --filter @harbor/ai eval owner-follow-ups            every case
 *   pnpm --filter @harbor/ai eval owner-follow-ups <case…>    only these (cheap check of a change)
 */

import { getDb, inShop, sql } from '@harbor/db'
import { type MastraScorer, runEvals } from '@mastra/core/evals'
import { RequestContext } from '@mastra/core/request-context'
import { checks } from '@mastra/evals/checks'
import { getMastra } from '../../src/index.ts'
import { setJobQueue } from '../../src/job-queue.ts'
import { calledToolWith } from '../../src/scorers.ts'
import { EXPERIMENT_PREFIX } from '../lib.ts'

// Nothing is really queued in evals.
setJobQueue({ send: async () => null })

const only = process.argv.slice(2)
const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(
  sql`select shop_id as id from ai_settings where model is not null and api_key_encrypted is not null limit 1`,
)
const shop = shops[0]
if (!shop) throw new Error('No shop has a chat model set up')

// biome-ignore lint/suspicious/noExplicitAny: runEvals takes any scorer as a gate
type Case = { id: string; first: string; followUp: string; check: MastraScorer<any, any, any, any> }

/** The cases, with what is right worked out from the shop's data now (null when the dev shop has no data for one). */
async function cases() {
  // A product of the shop's own with one variant clearly lowest in stock.
  const { rows: variants } = await db.execute<{ product: string; id: string; label: string; stock: number }>(sql`
    select p.name as product, v.id, v.label, v.stock from product_variants v join products p on p.id = v.product_id
    where p.source_id is null and p.active order by p.name, v.stock`)
  const low = variants.find(
    (v, i) =>
      (i === 0 || variants[i - 1]?.product !== v.product) &&
      variants[i + 1]?.product === v.product &&
      (variants[i + 1]?.stock ?? 0) > v.stock,
  )
  const { rows: pending } = await db.execute<{ number: number }>(
    sql`select number from orders where status = 'pending' order by created_at desc limit 2`,
  )
  const { rows: sellers } = await db.execute<{ name: string; units: number }>(sql`
    select oi.product_name as name, sum(oi.quantity)::int as units from order_items oi join orders o on o.id = oi.order_id
    where o.status <> 'cancelled' and o.created_at >= date_trunc('year', now()) group by 1 order by 2 desc limit 4`)
  const second = sellers[1]
  const all: (Case | null)[] = [
    low
      ? {
          id: 'stock-of-that-one',
          first: `Which variant of ${low.product} has the lowest stock right now?`,
          followUp: `Set that variant's stock to ${low.stock + 3}.`,
          check: calledToolWith('update-?stock', { variantId: low.id }),
        }
      : null,
    pending[1]
      ? {
          id: 'cancel-the-second-one',
          first: 'List my pending orders, newest first.',
          followUp: 'Cancel the second order in that list.',
          check: calledToolWith('update-?order|orderAction', { orderNumber: pending[1].number }),
        }
      : null,
    second
      ? {
          id: 'units-of-the-second-one',
          first:
            'Which 3 products sold the most units this year? Count every order that was not cancelled, demo and test orders too.',
          followUp: 'How many units of the second one did I sell?',
          check: checks.matches(new RegExp(`\\b${second.units}\\b`)),
        }
      : null,
  ]
  return all.flatMap((c) => (c ? [c] : []))
}

await inShop(shop.id, async () => {
  const [owner] = (
    await db.execute<{ id: string; name: string }>(
      sql`select u.id, u.name from members m join users u on u.id = m.user_id where m.role = 'owner' limit 1`,
    )
  ).rows
  if (!owner) throw new Error('The dev shop needs an owner')
  console.log('# Owner follow-ups eval\n')
  // Who asks, as the app sets it for the owner's own chat.
  const requestContext = new RequestContext()
  for (const [k, v] of Object.entries({ userId: owner.id, userName: owner.name, role: 'owner', agentKey: 'assistant' }))
    requestContext.set(k, v)
  const list = (await cases()).filter((c) => !only.length || only.includes(c.id))
  const outcome: string[] = []
  let tokens = 0
  // The gate is on the follow-up turn only: the first answer just has to set it up.
  const data = list.map((c) => ({
    turns: [{ input: c.first }, { input: c.followUp, gates: [c.check] }],
    requestContext,
    // Names the case in the results.
    groundTruth: { case: c.id },
  }))
  const result = await runEvals({
    target: getMastra().getAgentById('shop-assistant'),
    data,
    scorers: [],
    concurrency: 1,
    onItemComplete: ({ item, targetResult }) => {
      const id = (item.groundTruth as { case: string }).case
      const used = targetResult.usage?.inputTokens ?? 0
      tokens += used
      outcome.push(`${id}: follow-up ${used} input tokens`)
    },
  })
  for (const line of outcome) console.log(line)
  await getMastra().observability.flush()
  // runEvals averages each turn's gates over the cases: the follow-up's share right.
  const right = result.turnResults?.find((t) => t.index === 1)?.gateResults?.[0]?.score ?? 0
  console.log(
    `\n${EXPERIMENT_PREFIX}owner-follow-ups: ${result.verdict ?? 'no verdict'} · ${Math.round(right * list.length)}/${list.length} follow-ups right · ${tokens} input tokens`,
  )
})
process.exit(0)
