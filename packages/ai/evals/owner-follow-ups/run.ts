/**
 * Owner follow-ups eval: the owner asks something, then a follow-up that needs what the first answer found ("set that one
 * to 7", "cancel the second one"). It measures whether the assistant still gets the follow-up right, and what the
 * chat costs in model calls and input tokens. Run it before and after a change to what earlier turns keep in the
 * prompt (e.g. hiding old tool results with Mastra's ToolCallFilter) to compare. Cards are declined, so the shop is
 * unchanged.
 *
 *   pnpm --filter @omni/ai eval:owner-follow-ups [label]
 */
import { getDb, inShop, sql } from '@omni/db'
import { answerShopAssistant, askShopAssistant, forgetAssistantChat } from '../../src/index.ts'
import { setJobQueue } from '../../src/job-queue.ts'
import { recordEval } from '../lib.ts'

// Nothing is really queued in evals.
setJobQueue({ send: async () => null })

const label = process.argv[2] ?? 'owner-follow-ups'
const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(
  sql`select shop_id as id from ai_settings where model is not null and api_key_encrypted is not null limit 1`,
)
const shop = shops[0]
if (!shop) throw new Error('No shop has a chat model set up')

type Reply = Awaited<ReturnType<typeof askShopAssistant>>
type Case = {
  name: string
  /** The two questions, and whether the second reply is right. */
  setup: () => Promise<{ first: string; then: string; right: (reply: Reply) => boolean; want: string } | null>
}

const numbers = (text: string) => (text.replace(/(\d),(?=\d)/g, '$1').match(/\d+(?:\.\d+)?/g) ?? []).map(Number)

const CASES: Case[] = [
  {
    name: 'stock of "that one"',
    setup: async () => {
      // A product of the shop's own with one variant clearly lowest in stock.
      const { rows } = await db.execute<{ product: string; id: string; label: string; stock: number }>(sql`
        select p.name as product, v.id, v.label, v.stock from product_variants v join products p on p.id = v.product_id
        where p.source_id is null and p.active order by p.name, v.stock`)
      const low = rows.find(
        (v, i) =>
          (i === 0 || rows[i - 1]?.product !== v.product) &&
          rows[i + 1]?.product === v.product &&
          (rows[i + 1]?.stock ?? 0) > v.stock,
      )
      if (!low) return null
      return {
        first: `Which variant of ${low.product} has the lowest stock right now?`,
        then: `Set that variant's stock to ${low.stock + 3}.`,
        want: `a stock card for ${low.label}`,
        right: (r) =>
          /update-?stock/i.test(r.waiting?.toolName ?? '') &&
          (r.waiting?.args as { variantId?: string })?.variantId === low.id,
      }
    },
  },
  {
    name: 'cancel "the second one"',
    setup: async () => {
      const { rows } = await db.execute<{ number: number }>(
        sql`select number from orders where status = 'pending' order by created_at desc limit 2`,
      )
      const second = rows[1]
      if (!second) return null
      return {
        first: 'List my pending orders, newest first.',
        then: 'Cancel the second order in that list.',
        want: `a cancel card for #${second.number}`,
        right: (r) => {
          const args = r.waiting?.args as { orderNumber?: number; action?: string } | undefined
          return /update-?order|orderAction/i.test(r.waiting?.toolName ?? '') && args?.orderNumber === second.number
        },
      }
    },
  },
  {
    name: 'units of "the second one"',
    setup: async () => {
      const { rows } = await db.execute<{ name: string; units: number }>(sql`
        select oi.product_name as name, sum(oi.quantity)::int as units from order_items oi join orders o on o.id = oi.order_id
        where o.status <> 'cancelled' and o.created_at >= date_trunc('year', now()) group by 1 order by 2 desc limit 4`)
      // The AI may leave out the dev shop's test products ("Eval …"): the second of either list counts.
      const second = rows[1]
      const secondReal = rows.filter((r) => !/^eval\b/i.test(r.name))[1]
      if (!second) return null
      const ok = [second, secondReal].flatMap((r) => (r ? [r] : []))
      return {
        first: 'Which 3 products sold the most units this year, not counting cancelled orders?',
        then: 'How many units of the second one did I sell?',
        want: ok.map((r) => `${r.units} (${r.name})`).join(' or '),
        right: (r) => ok.some((o) => numbers(r.text).includes(o.units)),
      }
    },
  },
]

await inShop(shop.id, async () => {
  const [owner] = (
    await db.execute<{ id: string; name: string }>(
      sql`select u.id, u.name from members m join users u on u.id = m.user_id where m.role = 'owner' limit 1`,
    )
  ).rows
  if (!owner) throw new Error('The dev shop needs an owner')
  const who = { userId: owner.id, userName: owner.name, role: 'owner', chat: 'eval' }
  const now = async () => (await db.execute<{ t: string }>(sql`select now()::text as t`)).rows[0]?.t ?? ''
  const started = await now()
  console.log(`# Owner follow-ups eval (${label})\n`)
  let passed = 0
  let total = 0
  for (const c of CASES) {
    const spec = await c.setup()
    if (!spec) {
      console.log(`SKIP  ${c.name}: the dev shop has no data for it`)
      continue
    }
    total++
    await forgetAssistantChat(who).catch(() => undefined)
    const first = await askShopAssistant([{ role: 'user', content: spec.first }], who)
    const from = await now()
    const reply = await askShopAssistant([{ role: 'user', content: spec.then }], who)
    // Leave nothing waiting: the card is declined, so nothing changes.
    if (reply.waiting)
      await answerShopAssistant(who, { runId: reply.waiting.runId, approved: false }).catch(() => undefined)
    if (first.waiting)
      await answerShopAssistant(who, { runId: first.waiting.runId, approved: false }).catch(() => undefined)
    const ok = spec.right(reply)
    if (ok) passed++
    // The follow-up's own replies (each one model call or more), recorded by the usage exporter.
    await new Promise((r) => setTimeout(r, 6000))
    const [used] = (
      await db.execute<{ calls: number; input: number }>(sql`
        select count(*)::int as calls, coalesce(sum(input_tokens), 0)::int as input from ai_usage
        where source = 'assistant' and agent <> 'observer' and created_at >= ${from}::timestamptz
          and created_at < ${from}::timestamptz + interval '10 minutes'`)
    ).rows
    console.log(
      `${ok ? 'PASS' : 'FAIL'}  ${c.name}: want ${spec.want} · follow-up used ${reply.tools.join(', ') || 'no tools'} · ${used?.calls ?? 0} replies, ${used?.input ?? 0} input tokens${ok ? '' : `\n        got: ${JSON.stringify(reply.waiting?.args ?? reply.text).slice(0, 240)}`}`,
    )
  }
  await forgetAssistantChat(who).catch(() => undefined)
  await new Promise((r) => setTimeout(r, 6000))
  const [all] = (
    await db.execute<{ calls: number; input: number; cached: number }>(sql`
      select count(*)::int as calls, coalesce(sum(input_tokens), 0)::int as input, coalesce(sum(cached_tokens), 0)::int as cached
      from ai_usage where source = 'assistant' and created_at >= ${started}::timestamptz`)
  ).rows
  recordEval('owner-follow-ups', label, passed, total)
  console.log(
    `\n${passed}/${total} right · whole run: ${all?.calls ?? 0} replies, ${all?.input ?? 0} input tokens (${all?.cached ?? 0} cached)`,
  )
})
process.exit(0)
