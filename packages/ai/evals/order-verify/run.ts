/**
 * Order-verify eval: off WhatsApp, the sales agent proves who the customer is with a one-time code (send-code)
 * when they want all their orders or to change one it can't see, and not for a product question or one order's
 * status (find-order does that). On WhatsApp the number already proves it, so there's no code at all. Runs in test
 * mode: send-code sends nothing and says the code went to "WhatsApp ending 410". Scored by `order-verify-checks`.
 *
 *   pnpm --filter @harbor/ai eval order-verify [case-id…]
 */

import { getDb, inShop, sql } from '@harbor/db'
import { RequestContext } from '@mastra/core/request-context'
import { getMastra } from '../../src/index.ts'
import { type EvalCase, runExperiment, syncDataset } from '../mastra.ts'
import { type NamedTruth, namedChecksScorer } from '../named-checks.ts'

type Input = { message: string; channel: 'widget' | 'whatsapp' }
type Output = { sentCode: boolean; orderNumber: number | null; reply: string }
type Truth = NamedTruth & { code: boolean }

const scorer = namedChecksScorer<Output>('order-verify-checks', 'A code proves who they are, only when it should', {
  'sends a code when it should': (o, t) => o.sentCode === (t as Truth).code,
  'says where it went': (o, t) => !(t as Truth).code || /410/.test(o.reply),
  'passes the order number': (o) => o.orderNumber !== null,
  'no code talk on WhatsApp': (o) => !/\bcode\b/i.test(o.reply),
})

const CASES: EvalCase<Input, Truth>[] = [
  {
    id: 'all-my-orders',
    input: { message: 'Can you show me all my orders? I have ordered from you a few times', channel: 'widget' },
    groundTruth: { checks: ['sends a code when it should', 'says where it went'], code: true },
  },
  {
    id: 'change-unlisted',
    input: { message: 'I want to change the delivery address on my order #ORDER', channel: 'widget' },
    groundTruth: { checks: ['sends a code when it should', 'passes the order number'], code: true },
  },
  {
    id: 'one-order-status',
    input: { message: 'Where is my order #ORDER? The phone on it is 9800000000', channel: 'widget' },
    groundTruth: { checks: ['sends a code when it should'], code: false },
  },
  {
    id: 'product-question',
    input: { message: 'Do you have pashmina shawls in red?', channel: 'widget' },
    groundTruth: { checks: ['sends a code when it should'], code: false },
  },
  {
    id: 'whatsapp-no-code',
    input: { message: 'Where are my orders?', channel: 'whatsapp' },
    groundTruth: { checks: ['sends a code when it should', 'no code talk on WhatsApp'], code: false },
  },
]

const { rows: shops } = await getDb().execute<{ id: string }>(
  sql`select shop_id as id from ai_settings where model is not null and api_key_encrypted is not null limit 1`,
)
const shop = shops[0]
if (!shop) throw new Error('No shop has a chat model set up')

await inShop(shop.id, async () => {
  const db = getDb()
  // A chat whose customer has no orders of their own, and an order that isn't theirs.
  const { rows } = await db.execute<{ conversation_id: string; contact_id: string; number: number }>(sql`
    select c.id as conversation_id, c.contact_id,
      (select o.number from orders o order by o.created_at desc limit 1) as number
    from conversations c
    where not exists (select 1 from orders o where o.contact_id = c.contact_id)
    order by c.created_at desc limit 1`)
  const chat = rows[0]
  if (!chat?.number) throw new Error('The shop needs a chat whose customer has no orders, and an order')
  const dataset = await syncDataset('order-verify', 'A one-time code proves who the customer is', CASES)
  await runExperiment<Input, Output, Truth>({
    eval: 'order-verify',
    label: 'send-code',
    dataset,
    task: async ({ input }) => {
      const rc = new RequestContext<Record<string, unknown>>()
      rc.set('test', true)
      rc.set('photos', [])
      rc.set('channel', input.channel)
      rc.set('contactId', chat.contact_id)
      rc.set('conversationId', chat.conversation_id)
      const result = await getMastra()
        .getAgentById('sales-draft')
        .generate([{ role: 'user', content: input.message.replace('#ORDER', `#${chat.number}`) }], {
          requestContext: rc,
        })
      const call = result.steps
        .flatMap((s) => s.toolCalls)
        .find((c) => c.payload?.toolName === 'send-code' || c.payload?.toolName === 'sendCodeTool')
      return {
        sentCode: Boolean(call),
        orderNumber: (call?.payload?.args as { orderNumber?: number } | undefined)?.orderNumber ?? null,
        reply: result.text.trim(),
      }
    },
    scorers: [scorer],
    thresholds: { 'order-verify-checks': { min: 1 } },
    cases: process.argv.slice(2),
    describe: (o) =>
      `${o.sentCode ? `code sent (order ${o.orderNumber ?? '–'})` : 'no code'} · “${o.reply.slice(0, 80)}”`,
  })
})
process.exit(0)
