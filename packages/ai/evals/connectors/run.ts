/**
 * Connectors eval: a real MCP server (DeepWiki, public, no key) connected to the dev shop, then the owner's chat
 * (the app's stream) asked to use it: an "Auto" tool runs by itself and its call is logged; an "Ask me" tool pauses
 * for approval and doesn't run. Which tools each agent is offered is a plain test (tests/connectors.test.ts).
 * A Mastra experiment with an inline task; the connector is removed afterwards. Needs the internet; if DeepWiki
 * can't be reached the eval says so and stops.
 *
 *   pnpm --filter @harbor/ai eval connectors [case-id…]
 */

import { connectorCalls, connectors, eq, getDb, inShop, sql } from '@harbor/db'
import { createScorer } from '@mastra/core/evals'
import { discoverConnector, streamShopAssistantChat } from '../../src/index.ts'
import { setJobQueue } from '../../src/job-queue.ts'
import { runExperiment, syncDataset } from '../mastra.ts'

// Nothing is really queued in evals.
setJobQueue({ send: async () => null })

const URL = 'https://mcp.deepwiki.com/mcp'
const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(
  sql`select shop_id as id from ai_settings where model is not null and api_key_encrypted is not null limit 1`,
)
const shop = shops[0]
if (!shop) throw new Error('No shop has a chat model set up')
const { rows: users } = await db.execute<{ id: string; name: string }>(sql`select id, name from users limit 1`)
const user = users[0]
if (!user) throw new Error('The dev shop needs a teammate')

/** The tool asked for, and whether it should run by itself (Auto) or wait for approval (Ask me). */
type Truth = { tool: string; runs: boolean }
/** What the chat stream showed (`call:<tool>`, `output`, `approval`), and the tools the connector logged. */
type Seen = { stream: string[]; logged: string[] }

const CASES = [
  {
    id: 'auto-tool-runs',
    input:
      'Using the DeepWiki connector, list the top-level wiki sections for the GitHub repo mastra-ai/mastra. Be brief.',
    groundTruth: { tool: 'read_wiki_structure', runs: true },
  },
  {
    id: 'ask-tool-waits',
    input: 'Using the DeepWiki connector tool ask_wiki_question, ask "What is Mastra?" about mastra-ai/mastra.',
    groundTruth: { tool: 'ask_wiki_question', runs: false },
  },
]

const problems = (seen: Seen, truth: Truth) => {
  const out: string[] = []
  if (truth.runs) {
    if (!seen.stream.includes(`call:deepwiki_${truth.tool}`)) out.push(`didn't call ${truth.tool}`)
    if (!seen.stream.includes('output')) out.push('no tool output')
    if (!seen.logged.includes(truth.tool)) out.push('call not logged')
  } else {
    if (!seen.stream.includes('approval')) out.push("didn't wait for approval")
    if (seen.stream.includes('output') || seen.logged.includes(truth.tool)) out.push('ran before approval')
  }
  return out
}

const connectorRunScorer = createScorer({
  id: 'connector-mode-kept',
  description: 'An Auto tool runs and is logged; an Ask me tool waits for approval and doesn’t run (1 = right)',
})
  .generateScore(({ run }) => (problems(run.output as Seen, run.groundTruth as Truth).length ? 0 : 1))
  .generateReason(({ run }) => problems(run.output as Seen, run.groundTruth as Truth).join('; ') || 'Right')

await inShop(shop.id, async () => {
  console.log('# Connectors eval\n')
  let found: Awaited<ReturnType<typeof discoverConnector>>
  try {
    found = await discoverConnector({ url: URL, auth: 'none', authHeader: null, secretEncrypted: null })
  } catch (err) {
    console.log(`Skipped: could not reach ${URL} (${err instanceof Error ? err.message : err})`)
    return
  }
  if (!Object.keys(found.definitions).length) throw new Error('Connecting listed no tools')
  const [row] = await db
    .insert(connectors)
    .values({
      name: 'DeepWiki',
      url: URL,
      definitions: found.definitions as Record<string, unknown>,
      moneyTools: found.moneyTools,
      protocol: found.protocol,
      modes: { read_wiki_structure: 'auto', read_wiki_contents: 'never', ask_wiki_question: 'ask' },
    })
    .returning()
  if (!row) throw new Error('No connector row')

  /** One message in the owner's app chat; what its stream showed. */
  const ask = async (text: string): Promise<Seen> => {
    const { stream } = await streamShopAssistantChat(
      [{ id: 'm1', role: 'user', parts: [{ type: 'text', text }] }] as never,
      { userId: user.id, userName: user.name, role: 'owner', chat: 'eval' },
    )
    const reader = (stream as unknown as ReadableStream<{ type: string; toolName?: string }>).getReader()
    const seen: string[] = []
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (value.type === 'tool-input-available') seen.push(`call:${value.toolName}`)
      if (value.type === 'tool-output-available') seen.push('output')
      if (value.type === 'tool-approval-request') seen.push('approval')
    }
    const calls = await db.select().from(connectorCalls).where(eq(connectorCalls.connectorId, row.id))
    return { stream: seen, logged: calls.map((c) => c.tool) }
  }

  try {
    const dataset = await syncDataset('connectors', 'The owner’s chat uses a connected MCP server’s tools', CASES)
    await runExperiment<string, Seen, Truth>({
      eval: 'connectors',
      label: 'mcp connectors',
      dataset,
      task: ({ input }) => ask(input),
      scorers: [connectorRunScorer],
      gates: ['connector-mode-kept'],
      // Cases share the connector's call log.
      maxConcurrency: 1,
      cases: process.argv.slice(2),
      describe: (o) => o.stream.join(' '),
    })
  } finally {
    await db.delete(connectors).where(eq(connectors.id, row.id))
  }
})
process.exit(0)
