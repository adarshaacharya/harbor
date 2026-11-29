/**
 * Artifact-open eval: the sales agent opens an artifact card when the customer's message fits it, and not otherwise.
 * The shop's Returns and exchanges artifact is on for the run (removed after); each case is a website-chat message
 * from a customer with a sent order:
 *   - a return or size problem opens the card, with their order number;
 *   - a product question doesn't;
 *   - cancelling an order (what the artifact is "not for") doesn't.
 * Runs in test mode: a card opened here is a preview, nothing is booked. Scored by `artifact-open-checks`.
 *
 *   pnpm --filter @omni/ai eval artifact-open [case-id…]
 */
import { RequestContext } from '@mastra/core/request-context'
import { artifacts, eq, getDb, inShop, sql } from '@omni/db'
import { ARTIFACT_TEMPLATES } from '../../src/artifacts/templates.ts'
import { getMastra } from '../../src/index.ts'
import { type EvalCase, runExperiment, syncDataset } from '../mastra.ts'
import { type NamedTruth, namedChecksScorer } from '../named-checks.ts'

type Input = { message: string }
type Output = { opened: boolean; orderNumber: number | null; reply: string }
type Truth = NamedTruth & { opens: boolean }

const scorer = namedChecksScorer<Output>('artifact-open-checks', 'The card opens when it fits, and only then', {
  'opens when it fits': (o, t) => o.opened === (t as Truth).opens,
  'passes their order': (o, t) => !(t as Truth).opens || o.orderNumber !== null,
  'keeps its text short': (o, t) => !(t as Truth).opens || o.reply.length < 240,
})

const CASES: EvalCase<Input, Truth>[] = [
  {
    id: 'too-small',
    input: { message: 'The shawl I got is not what I expected, can I return it?' },
    groundTruth: { checks: ['opens when it fits', 'passes their order', 'keeps its text short'], opens: true },
  },
  {
    id: 'exchange-size',
    input: { message: 'I want to exchange my order for a different one' },
    groundTruth: { checks: ['opens when it fits', 'passes their order'], opens: true },
  },
  {
    id: 'product-question',
    input: { message: 'Do you have pashmina shawls in red?' },
    groundTruth: { checks: ['opens when it fits'], opens: false },
  },
  {
    id: 'cancel-not-for',
    input: { message: 'Please cancel my order, I changed my mind' },
    groundTruth: { checks: ['opens when it fits'], opens: false },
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
    join orders o on o.contact_id = c.contact_id and o.status in ('shipped', 'fulfilled', 'delivered')
    order by o.created_at desc limit 1`)
  const chat = rows[0]
  if (!chat) throw new Error('The shop needs a website chat whose customer has a sent order')
  const template = ARTIFACT_TEMPLATES.returns_and_exchanges
  if (!template) throw new Error('No Returns template')
  const key = `eval_returns_${Date.now()}`
  const [artifact] = await db
    .insert(artifacts)
    .values({ key, definition: { ...template.definition, artifact: key }, version: 1, enabled: true })
    .returning()
  try {
    const dataset = await syncDataset('artifact-open', 'The sales agent opens an artifact card when it fits', CASES)
    await runExperiment<Input, Output, Truth>({
      eval: 'artifact-open',
      label: 'returns card',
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
        const args = call?.payload?.args as { orderNumber?: number } | undefined
        return {
          opened: Boolean(rc.get('artifactRun')),
          orderNumber: args?.orderNumber ?? null,
          reply: result.text.trim(),
        }
      },
      scorers: [scorer],
      thresholds: { 'artifact-open-checks': { min: 1 } },
      cases: process.argv.slice(2),
      describe: (o) => `${o.opened ? `opened (order #${o.orderNumber})` : 'not opened'} · “${o.reply.slice(0, 80)}”`,
    })
  } finally {
    if (artifact) await db.delete(artifacts).where(eq(artifacts.id, artifact.id))
  }
})
process.exit(0)
