/**
 * Which connector tools each agent gets: "Never" tools are never offered, automations get only "Auto" tools, an
 * agent the connector isn't opened to gets none, and the customer-facing AI gets no connector tools at all. The
 * connector is saved as connecting would save it (its tool list and money check), so nothing is reached.
 */

import { connectors, eq, getDb } from '@harbor/db'
import { RequestContext } from '@mastra/core/request-context'
import { describe, expect, it } from 'vitest'
import { connectorToolsets, getMastra } from '../src/index.ts'
import { inDevShop } from './shop.ts'

const tool = (name: string) => ({
  name,
  description: `Test tool ${name}`,
  inputSchema: { type: 'object' },
  server: { name: 'server' },
})

/** A connector with one tool on each mode, removed afterwards. */
async function withConnector(fn: () => Promise<void>) {
  const db = getDb()
  const [row] = await db
    .insert(connectors)
    .values({
      name: 'Test Wiki',
      url: 'https://mcp.example.com/mcp',
      definitions: { read_structure: tool('read_structure'), read_contents: tool('read_contents'), ask: tool('ask') },
      modes: { read_structure: 'auto', read_contents: 'never', ask: 'ask' },
      moneyTools: [],
    })
    .returning({ id: connectors.id })
  if (!row) throw new Error('No connector')
  try {
    await fn()
  } finally {
    await db.delete(connectors).where(eq(connectors.id, row.id))
  }
}

describe('connector tools', () => {
  it('offers the assistant its Auto and Ask tools, never the Never ones', () =>
    inDevShop(() =>
      withConnector(async () => {
        const tools = Object.keys((await connectorToolsets('assistant')).test_wiki ?? {})
        expect(tools.sort()).toEqual(['test_wiki_ask', 'test_wiki_read_structure'])
      }),
    ))

  it('gives automations only Auto tools', () =>
    inDevShop(() =>
      withConnector(async () => {
        const tools = Object.keys((await connectorToolsets('assistant', { unattended: true })).test_wiki ?? {})
        expect(tools).toEqual(['test_wiki_read_structure'])
      }),
    ))

  it('gives an agent it isn’t opened to none of its tools', () =>
    inDevShop(() =>
      withConnector(async () => {
        expect((await connectorToolsets('stock-checker')).test_wiki).toBeUndefined()
      }),
    ))

  it('gives the customer-facing AI no connector tools', () =>
    inDevShop(() =>
      withConnector(async () => {
        const rc = new RequestContext()
        rc.set('conversationId', '00000000-0000-0000-0000-000000000000')
        const tools = Object.keys(await getMastra().getAgentById('sales-draft').listTools({ requestContext: rc }))
        expect(tools.length).toBeGreaterThan(0)
        expect(tools.filter((t) => t.startsWith('test_wiki'))).toEqual([])
      }),
    ))
})
