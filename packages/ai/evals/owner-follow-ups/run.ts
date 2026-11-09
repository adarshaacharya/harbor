/**
 * Owner follow-ups eval: the owner asks something, then a follow-up that needs what the first answer found ("set that
 * one to 7", "cancel the second one"). It measures whether the assistant still gets the follow-up right, and what the
 * follow-up costs in input tokens. A Mastra dataset (the answers worked out from the shop's data) and experiment,
 * scored by `expected-answer`. Run it before and after a change to what earlier turns keep in the prompt (e.g. hiding
 * old tool results with Mastra's ToolCallFilter) to compare. Cards are declined, so the shop is unchanged.
 *
 *   pnpm --filter @omni/ai eval owner-follow-ups [label]
 */
import { getDb, inShop, sql } from '@omni/db'
import { answerShopAssistant, askShopAssistant, forgetAssistantChat } from '../../src/index.ts'
import { setJobQueue } from '../../src/job-queue.ts'
import { expectedAnswerScorer } from '../../src/scorers.ts'
import { runExperiment, syncDataset } from '../mastra.ts'

// Nothing is really queued in evals.
setJobQueue({ send: async () => null })

const label = process.argv[2] ?? 'owner-follow-ups'
const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(
  sql`select shop_id as id from ai_settings where model is not null and api_key_encrypted is not null limit 1`,
)
const shop = shops[0]
if (!shop) throw new Error('No shop has a chat model set up')

type Turns = { first: string; followUp: string }
type Expected = { card?: { tool: string; args: Record<string, unknown> }; anyValue?: (number | string)[] }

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
  const all: ({ id: string; input: Turns; groundTruth: Expected } | null)[] = [
    low
      ? {
          id: 'stock-of-that-one',
          input: {
            first: `Which variant of ${low.product} has the lowest stock right now?`,
            followUp: `Set that variant's stock to ${low.stock + 3}.`,
          },
          groundTruth: { card: { tool: 'update-?stock', args: { variantId: low.id } } },
        }
      : null,
    pending[1]
      ? {
          id: 'cancel-the-second-one',
          input: { first: 'List my pending orders, newest first.', followUp: 'Cancel the second order in that list.' },
          groundTruth: { card: { tool: 'update-?order|orderAction', args: { orderNumber: pending[1].number } } },
        }
      : null,
    second
      ? {
          id: 'units-of-the-second-one',
          input: {
            first:
              'Which 3 products sold the most units this year? Count every order that was not cancelled, demo and test orders too.',
            followUp: 'How many units of the second one did I sell?',
          },
          groundTruth: { anyValue: [second.units] },
        }
      : null,
  ]
  return all.flatMap((c) => (c ? [c] : []))
}

type Answer = {
  text: string
  tools: string[]
  waiting: { toolName: string; args: Record<string, unknown> } | null
  inputTokens: number
}

await inShop(shop.id, async () => {
  const [owner] = (
    await db.execute<{ id: string; name: string }>(
      sql`select u.id, u.name from members m join users u on u.id = m.user_id where m.role = 'owner' limit 1`,
    )
  ).rows
  if (!owner) throw new Error('The dev shop needs an owner')
  console.log(`# Owner follow-ups eval (${label})\n`)
  const now = async () => (await db.execute<{ t: string }>(sql`select now()::text as t`)).rows[0]?.t ?? ''
  const dataset = await syncDataset(
    'owner-follow-ups',
    'A question, then a follow-up that needs its answer',
    (await cases()).map((c) => ({ ...c, metadata: { case: c.id } })),
  )
  const run = await runExperiment<Turns, Answer, Expected>({
    eval: 'owner-follow-ups',
    label,
    dataset,
    // One at a time: each follow-up's tokens are read from AI usage by time.
    maxConcurrency: 1,
    task: async ({ input, metadata }) => {
      // Each case in a fresh chat of its own.
      const who = {
        userId: owner.id,
        userName: owner.name,
        role: 'owner',
        chat: `eval:owner-follow-ups:${metadata?.case ?? 'case'}`,
      }
      try {
        const first = await askShopAssistant([{ role: 'user', content: input.first }], who)
        const from = await now()
        const reply = await askShopAssistant([{ role: 'user', content: input.followUp }], who)
        // Leave nothing waiting: cards are declined, so nothing changes.
        for (const w of [reply.waiting, first.waiting]) {
          if (w) await answerShopAssistant(who, { runId: w.runId, approved: false }).catch(() => undefined)
        }
        await new Promise((r) => setTimeout(r, 6000))
        const [used] = (
          await db.execute<{ input: number }>(sql`
            select coalesce(sum(input_tokens), 0)::int as input from ai_usage
            where source = 'assistant' and agent <> 'observer' and created_at >= ${from}::timestamptz`)
        ).rows
        return {
          text: reply.text,
          tools: reply.tools,
          waiting: reply.waiting
            ? { toolName: reply.waiting.toolName, args: reply.waiting.args as Record<string, unknown> }
            : null,
          inputTokens: used?.input ?? 0,
        }
      } finally {
        await forgetAssistantChat(who).catch(() => undefined)
      }
    },
    scorers: [expectedAnswerScorer],
    gates: ['expected-answer'],
    describe: (a) => `used ${a.tools.join(', ') || 'no tools'}`,
  })
  for (const r of run.results) {
    console.log(
      `${r.scores['expected-answer'] === 1 ? 'PASS' : 'FAIL'}  ${r.case}: follow-up used ${r.output?.tools.join(', ') || 'no tools'} · ${r.output?.inputTokens ?? 0} input tokens`,
    )
  }
  const tokens = run.results.reduce((n, r) => n + (r.output?.inputTokens ?? 0), 0)
  console.log(`\nFollow-ups: ${tokens} input tokens in all`)
})
process.exit(0)
