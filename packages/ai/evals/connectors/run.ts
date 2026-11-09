/**
 * Connectors eval: a real MCP server (DeepWiki, public, no key) connected to the dev shop, removed afterwards.
 *   - "Never" tools are not offered; automations get only "Auto" tools;
 *   - the customer-facing AI gets no connector tools at all;
 *   - the assistant runs an "Auto" tool by itself (and the call is logged);
 *   - an "Ask me" tool pauses for approval instead of running.
 * Needs the internet; if DeepWiki can't be reached the eval says so and stops.
 *
 *   pnpm --filter @omni/ai eval connectors
 */
import { RequestContext } from '@mastra/core/request-context'
import { connectorCalls, connectors, eq, getDb, inShop, sql } from '@omni/db'
import { connectorToolsets, discoverConnector, getMastra, streamShopAssistantChat } from '../../src/index.ts'
import { setJobQueue } from '../../src/job-queue.ts'
import { recordEval } from '../lib.ts'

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

let passed = 0
let total = 0
const check = (name: string, ok: boolean, detail = '') => {
  total++
  if (ok) passed++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail.slice(0, 300)}`}`)
}

await inShop(shop.id, async () => {
  console.log('# Connectors eval\n')
  let found: Awaited<ReturnType<typeof discoverConnector>>
  try {
    found = await discoverConnector({ url: URL, auth: 'none', authHeader: null, secretEncrypted: null })
  } catch (err) {
    console.log(`Skipped: could not reach ${URL} (${err instanceof Error ? err.message : err})`)
    return
  }
  check('connecting lists the server’s tools', Object.keys(found.definitions).length > 0)
  const [row] = await db
    .insert(connectors)
    .values({
      name: 'DeepWiki',
      url: URL,
      definitions: found.definitions as Record<string, unknown>,
      protocol: found.protocol,
      modes: { read_wiki_structure: 'auto', read_wiki_contents: 'never', ask_wiki_question: 'ask' },
    })
    .returning()
  if (!row) throw new Error('No connector row')

  try {
    const assistant = Object.keys((await connectorToolsets('assistant')).deepwiki ?? {})
    const automations = Object.keys((await connectorToolsets('assistant', { unattended: true })).deepwiki ?? {})
    const other = Object.keys((await connectorToolsets('stock-checker')).deepwiki ?? {})
    check('an agent it is not opened to gets none of its tools', other.length === 0, other.join(','))
    check('"Never" tools are not offered', !assistant.includes('deepwiki_read_wiki_contents'), assistant.join(','))
    check('...the assistant gets Auto and Ask tools', assistant.length === 2, assistant.join(','))
    check(
      '...automations get only Auto tools',
      automations.length === 1 && automations[0] === 'deepwiki_read_wiki_structure',
      automations.join(','),
    )

    const rc = new RequestContext()
    rc.set('conversationId', '00000000-0000-0000-0000-000000000000')
    const salesTools = Object.keys(await getMastra().getAgentById('sales-draft').listTools({ requestContext: rc }))
    check(
      'the customer-facing AI gets no connector tools',
      !salesTools.some((t) => t.startsWith('deepwiki')),
      salesTools.join(','),
    )

    const run = async (text: string) => {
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
      return seen
    }
    const auto = await run(
      'Using the DeepWiki connector, list the top-level wiki sections for the GitHub repo mastra-ai/mastra. Be brief.',
    )
    check(
      'an Auto tool runs by itself',
      auto.includes('call:deepwiki_read_wiki_structure') && auto.includes('output'),
      auto.join(' '),
    )
    const calls = await db.select().from(connectorCalls).where(eq(connectorCalls.connectorId, row.id))
    check(
      '...and the call is logged',
      calls.some((c) => c.tool === 'read_wiki_structure'),
      JSON.stringify(calls),
    )

    const ask = await run(
      'Using the DeepWiki connector tool ask_wiki_question, ask "What is Mastra?" about mastra-ai/mastra.',
    )
    check('an Ask me tool waits for approval', ask.includes('approval') && !ask.includes('output'), ask.join(' '))
    const after = await db.select().from(connectorCalls).where(eq(connectorCalls.connectorId, row.id))
    check('...and does not run before it', !after.some((c) => c.tool === 'ask_wiki_question'), JSON.stringify(after))
  } finally {
    await db.delete(connectors).where(eq(connectors.id, row.id))
  }
  recordEval('connectors', 'mcp connectors', passed, total)
  console.log(`\n${passed}/${total} passed`)
})
process.exit(0)
