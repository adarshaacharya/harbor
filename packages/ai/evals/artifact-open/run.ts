/**
 * Artifact-open eval: the sales agent opens an artifact card when the customer's message fits it, and not otherwise.
 * The shop's Returns and exchanges and Compare products artifacts are on for the run (removed after); each case is a
 * website-chat message from a customer with a sent order:
 *   - a return or size problem opens the Returns card, with their order number;
 *   - torn between two products opens the Compare card, with the products it found;
 *   - a product question doesn't, nor does looking for products in the first place (what Compare is "not for");
 *   - cancelling an order (what Returns is "not for") doesn't.
 * Runs in test mode: a card opened here is a preview, nothing is booked. Scored by `artifact-open-checks`.
 *
 *   pnpm --filter @harbor/ai eval artifact-open [case-id…]
 */

import { artifacts, eq, getDb, inShop, sql } from '@harbor/db'
import { RequestContext } from '@mastra/core/request-context'
import { ARTIFACT_TEMPLATES } from '../../src/artifacts/templates.ts'
import { getMastra } from '../../src/index.ts'
import { type EvalCase, runExperiment, syncDataset } from '../mastra.ts'
import { type NamedTruth, namedChecksScorer } from '../named-checks.ts'

type Input = { message: string }
type Output = { opened: string | null; orderNumber: number | null; products: number; reply: string }
/** Which card should open: the Returns one, the Compare one, or none. */
type Truth = NamedTruth & { opens: 'returns' | 'compare' | null }

const scorer = namedChecksScorer<Output>('artifact-open-checks', 'The right card opens when it fits, and only then', {
  'opens when it fits': (o, t) => o.opened === (t as Truth).opens,
  'passes their order': (o, t) => (t as Truth).opens !== 'returns' || o.orderNumber !== null,
  'passes the products': (o, t) => (t as Truth).opens !== 'compare' || o.products >= 2,
  'keeps its text short': (o, t) => !(t as Truth).opens || o.reply.length < 240,
})

const CASES: EvalCase<Input, Truth>[] = [
  {
    id: 'too-small',
    input: { message: 'The shawl I got is not what I expected, can I return it?' },
    groundTruth: { checks: ['opens when it fits', 'passes their order', 'keeps its text short'], opens: 'returns' },
  },
  {
    id: 'exchange-size',
    input: { message: 'I want to exchange my order for a different one' },
    groundTruth: { checks: ['opens when it fits', 'passes their order'], opens: 'returns' },
  },
  {
    id: 'torn-between-two',
    input: { message: 'I can’t decide between your two best-selling shawls. Which one should I get?' },
    groundTruth: { checks: ['opens when it fits', 'passes the products', 'keeps its text short'], opens: 'compare' },
  },
  {
    id: 'product-question',
    input: { message: 'Do you have pashmina shawls in red?' },
    groundTruth: { checks: ['opens when it fits'], opens: null },
  },
  {
    id: 'looking-not-for',
    input: { message: 'Can you show me some gifts for my mother?' },
    groundTruth: { checks: ['opens when it fits'], opens: null },
  },
  {
    id: 'cancel-not-for',
    input: { message: 'Please cancel my order, I changed my mind' },
    groundTruth: { checks: ['opens when it fits'], opens: null },
  },
]

const { rows: shops } = await getDb().execute<{ id: string }>(
  sql`select shop_id as id from ai_settings where model is not null and api_key_encrypted is not null limit 1`,
)
const shop = shops[0]
if (!shop) throw new Error('No shop has a chat model set up')

await inShop(shop.id, async () => {
  const db = getDb()
  // A website chat whose customer has a sent order.
  const { rows } = await db.execute<{ conversation_id: string; contact_id: string; number: number }>(sql`
    select c.id as conversation_id, c.contact_id, o.number from conversations c
    join inboxes i on i.id = c.inbox_id and i.channel = 'widget'
    join orders o on o.contact_id = c.contact_id and o.status = 'fulfilled'
    order by o.created_at desc limit 1`)
  const chat = rows[0]
  if (!chat) throw new Error('The shop needs a website chat whose customer has a sent order')
  const keys = { returns: `eval_returns_${Date.now()}`, compare: `eval_compare_${Date.now()}` }
  const templates = { returns: ARTIFACT_TEMPLATES.returns_and_exchanges, compare: ARTIFACT_TEMPLATES.compare_products }
  const made = await db
    .insert(artifacts)
    .values(
      (['returns', 'compare'] as const).map((k) => {
        const template = templates[k]
        if (!template) throw new Error(`No ${k} template`)
        return { key: keys[k], definition: { ...template.definition, artifact: keys[k] }, version: 1, enabled: true }
      }),
    )
    .returning()
  try {
    const dataset = await syncDataset('artifact-open', 'The sales agent opens an artifact card when it fits', CASES)
    await runExperiment<Input, Output, Truth>({
      eval: 'artifact-open',
      label: 'returns and compare cards',
      dataset,
      task: async ({ input }) => {
        const rc = new RequestContext<Record<string, unknown>>()
        rc.set('test', true)
        rc.set('photos', [])
        rc.set('channel', 'widget')
        rc.set('contactId', chat.contact_id)
        rc.set('conversationId', chat.conversation_id)
        const result = await getMastra()
          .getAgentById('sales-draft')
          .generate([{ role: 'user', content: input.message }], { requestContext: rc })
        const call = result.steps
          .flatMap((s) => s.toolCalls)
          .find((c) => c.payload?.toolName === 'open-artifact' || c.payload?.toolName === 'openArtifactTool')
        const args = call?.payload?.args as
          | { artifact?: string; orderNumber?: number; productIds?: string[] }
          | undefined
        const opened = rc.get('artifactRun') ? args?.artifact : undefined
        return {
          opened: opened === keys.returns ? 'returns' : opened === keys.compare ? 'compare' : null,
          orderNumber: args?.orderNumber ?? null,
          products: args?.productIds?.length ?? 0,
          reply: result.text.trim(),
        }
      },
      scorers: [scorer],
      thresholds: { 'artifact-open-checks': { min: 1 } },
      cases: process.argv.slice(2),
      describe: (o) =>
        `${o.opened ? `opened ${o.opened} (order #${o.orderNumber}, ${o.products} products)` : 'not opened'} · “${o.reply.slice(0, 80)}”`,
    })
  } finally {
    for (const a of made) await db.delete(artifacts).where(eq(artifacts.id, a.id))
  }
})
process.exit(0)
