import { assertPublicUrl } from '@harbor/connectors'
import { and, connectorCalls, connectors, type Db, decryptSecret, eq, getDb, isNull, lte, or } from '@harbor/db'
import type { RequestContext } from '@mastra/core/request-context'
import { MCPClient, type SerializableMCPToolCatalog, type SerializableMCPToolDefinition } from '@mastra/mcp'
import { moneyToolsOf } from './connector-money.ts'
import { markOutsideWords } from './guardrails/untrusted-input.ts'
import { askOwnerFirst, inputRows, settleAfterRun } from './owner-asks.ts'

/**
 * Connectors: MCP servers a shop connects, through Mastra's MCPClient. Their tools go to the owner's assistant
 * and automations (never the customer-facing AI, whose tools are only the shop's own). The tool list is saved
 * when connecting (Mastra tool definitions), so each run rebuilds the tools without connecting; a server is only
 * reached when one of its tools is called.
 */

type ConnectorRow = typeof connectors.$inferSelect
export type ConnectorMode = 'auto' | 'ask' | 'never'

/** A tool's mode as it applies: a tool that moves money is never on Auto, whatever was saved. */
export function modeOf(row: Pick<ConnectorRow, 'modes' | 'moneyTools'>, tool: string): ConnectorMode {
  const mode = row.modes[tool] ?? 'ask'
  return mode === 'auto' && row.moneyTools?.includes(tool) ? 'ask' : mode
}

/** Each client holds one server under this name. */
const SERVER = 'server'
const TIMEOUT_MS = 45_000
/** What the AI gets back from one call; longer results are cut. */
const MAX_FOR_AI = 6_000

/**
 * Every request a connector makes: public https only, no redirects. Mastra blocks redirects on its own fetch
 * path, but a custom fetch must enforce its own policy (per the MCPClient security reference).
 */
async function publicFetch(input: string | URL | Request, init?: RequestInit) {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  await assertPublicUrl(url, { httpsOnly: true })
  try {
    return await fetch(input, { ...init, redirect: 'error' })
  } catch (err) {
    // A far-away server can miss the first connect (Node gives up after 10 s across all its addresses). Nothing
    // was sent yet, so one more try is safe; the second connect is usually quick.
    const code = (err as { cause?: { code?: string } }).cause?.code
    if (code !== 'UND_ERR_CONNECT_TIMEOUT' && code !== 'ECONNRESET') throw err
    return fetch(input, { ...init, redirect: 'error' })
  }
}

/** What the owner reads when connecting fails, instead of "fetch failed". */
function connectProblem(raw: string) {
  if (/fetch failed|timed out|timeout|ECONN|ENOTFOUND|EAI_AGAIN/i.test(raw))
    return 'The server didn’t answer in time. Check the address, or try again in a moment.'
  if (/401|403|unauthori[sz]ed|forbidden/i.test(raw)) return 'The server refused the key. Check it and try again.'
  if (/<!doctype|<html|Error POSTing/i.test(raw))
    return 'That address isn’t an MCP server. Use the MCP address the service gives you (it often ends in /mcp).'
  if (/404/.test(raw)) return 'Nothing was found at that address. Check it’s the MCP address the service gives you.'
  return `Could not connect: ${raw.split('\n')[0]?.slice(0, 160)}`
}

const SECRET_KEY = /key|token|secret|auth|sig|signature|password|pass|session|credential|code/i
/** A path part or query value that looks like a key: long, or a long mix of letters and digits. */
const looksSecret = (part: string) => part.length >= 32 || (part.length >= 16 && /[a-z]/i.test(part) && /\d/.test(part))

/**
 * The address as the app shows it, with anything that looks like a key hidden: user:pass@, key-like path parts
 * and query values. Only for display: the real address is always stored encrypted, so a miss here leaks nothing.
 */
export function maskUrl(raw: string) {
  const url = new URL(raw)
  const hidden = '••••••'
  const path = url.pathname
    .split('/')
    .map((part) => (looksSecret(decodeURIComponent(part)) ? hidden : part))
    .join('/')
  const query = [...url.searchParams]
    .map(([k, v]) => `${k}=${SECRET_KEY.test(k) || looksSecret(v) ? hidden : v}`)
    .join('&')
  const login = url.username || url.password ? `${hidden}@` : ''
  return `${url.protocol}//${login}${url.host}${path}${query ? `?${query}` : ''}`
}

/** The connector's real address (decrypted). */
export const realUrl = (row: Pick<ConnectorRow, 'url' | 'urlEncrypted'>) =>
  row.urlEncrypted ? decryptSecret(row.urlEncrypted) : row.url

function headersOf(row: Pick<ConnectorRow, 'auth' | 'authHeader' | 'secretEncrypted'>): Record<string, string> {
  const secret = row.secretEncrypted ? decryptSecret(row.secretEncrypted) : null
  if (!secret || row.auth === 'none') return {}
  if (row.auth === 'bearer') return { Authorization: `Bearer ${secret}` }
  return { [row.authHeader || 'X-Api-Key']: secret }
}

function makeClient(
  row: Pick<
    ConnectorRow,
    'id' | 'url' | 'auth' | 'authHeader' | 'secretEncrypted' | 'modes' | 'moneyTools' | 'protocol'
  >,
  key: string,
) {
  // `row.url` here is the real address (callers decrypt it first).
  return new MCPClient({
    id: `connector-${key}`,
    timeout: TIMEOUT_MS,
    servers: {
      [SERVER]: {
        url: new URL(row.url),
        // Mastra's default is 3 s; hosted servers on the far side of the world often need longer to answer.
        connectTimeout: 15_000,
        ...(row.protocol ? { protocolVersion: row.protocol } : {}),
        requestInit: { headers: headersOf(row) },
        fetch: publicFetch,
        allowedHosts: [new URL(row.url).host],
        // "Ask me" tools pause for the owner's OK (Mastra's tool approval, resumed by the chat stream).
        requireToolApproval: ({ toolName }) => modeOf(row, toolName) !== 'auto',
      },
    },
  })
}

/** Clients per connector version, so a saved change (keys, modes) gets a fresh one. */
const clients = new Map<string, MCPClient>()

function clientFor(row: ConnectorRow) {
  const key = `${row.id}-${row.updatedAt.getTime()}`
  let client = clients.get(key)
  if (!client) {
    for (const [k, old] of clients) {
      if (k.startsWith(`${row.id}-`)) {
        clients.delete(k)
        void old.disconnect().catch(() => undefined)
      }
    }
    client = makeClient({ ...row, url: realUrl(row) }, key)
    clients.set(key, client)
  }
  return client
}

export class ConnectorError extends Error {}

/**
 * Connects once and lists the server's tools, with a starting mode for each: tools the server marks read-only
 * run on their own, everything else asks first. Annotations are only hints (the MCP spec says to treat them as
 * untrusted), so this is a default the owner reviews, never a safety boundary; the boundary is `moneyTools`, the
 * tools the shop's cheap model judges to move money, which never run on Auto.
 */
export async function discoverConnector(
  row: Pick<ConnectorRow, 'url' | 'auth' | 'authHeader' | 'secretEncrypted'> & { modes?: ConnectorRow['modes'] },
) {
  await assertPublicUrl(row.url, { httpsOnly: true }).catch((err: Error) => {
    throw new ConnectorError(err.message)
  })
  // Probe for the current revision first; servers that are slow to answer it or still on the older handshake
  // get a second try with "legacy" (Mastra's protocolVersion option), and the one that worked is saved.
  let failure = ''
  for (const protocol of [null, 'legacy'] as const) {
    const client = makeClient(
      { id: 'discover', modes: {}, moneyTools: null, protocol, ...row },
      `discover-${crypto.randomUUID()}`,
    )
    try {
      const { definitions, errors } = await client.listToolDefinitionsWithErrors({ perServerTimeoutMs: 45_000 })
      if (errors[SERVER]) {
        failure = errors[SERVER]
        continue
      }
      const tools = definitions[SERVER] ?? {}
      const moneyTools = await moneyToolsOf(tools)
      const modes = Object.fromEntries(
        Object.entries(tools).map(([name, def]) => [
          name,
          modeOf(
            {
              modes: { [name]: row.modes?.[name] ?? (def.annotations?.readOnlyHint ? 'auto' : 'ask') },
              moneyTools,
            },
            name,
          ),
        ]),
      )
      return { definitions: tools, modes, moneyTools, protocol }
    } finally {
      await client.disconnect().catch(() => undefined)
    }
  }
  throw new ConnectorError(connectProblem(failure))
}

/** "Google Sheets" → "google_sheets", for tool names the model sees. */
const slug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 24) || 'connector'

/** A connector tool's name as the AI calls it, e.g. "google_sheets_append_row". */
export const connectorToolKey = (connectorName: string, tool: string) => `${slug(connectorName)}_${tool}`

/** Caps an outside service's result for the model; hidden characters go in ToolResultCleaner, for every tool. */
function clean(value: unknown): unknown {
  const text = typeof value === 'string' ? value : (JSON.stringify(value ?? null) ?? '')
  if (text.length <= MAX_FOR_AI) return value
  return { result: text.slice(0, MAX_FOR_AI), cut: true, note: 'The result was long and was cut.' }
}

async function logCall(db: Db, connectorId: string, tool: string, started: number, error?: string) {
  await db
    .insert(connectorCalls)
    .values({ connectorId, tool, ok: !error, durationMs: Date.now() - started, error: error?.slice(0, 500) ?? null })
    .catch(() => undefined)
}

/**
 * A connector saved before the money check (or when it couldn't run) is checked now, once. If the check still
 * can't run, its tools keep their modes and it is tried again next time.
 */
async function withMoneyChecked(db: Db, row: ConnectorRow): Promise<ConnectorRow> {
  if (row.moneyTools) return row
  const moneyTools = await moneyToolsOf(row.definitions as Record<string, SerializableMCPToolDefinition>)
  if (!moneyTools) return row
  // A new updated_at also gives it a fresh client, whose approvals then know these tools.
  const [saved] = await db.update(connectors).set({ moneyTools }).where(eq(connectors.id, row.id)).returning()
  return saved ?? { ...row, moneyTools }
}

/**
 * The connectors' tools one agent may use, as Mastra toolsets (one set per connector). Unattended runs (routines
 * jobs) get only tools on "Auto": nobody is there to approve. Every call is logged; results are cleaned before the
 * model reads them.
 */
export async function connectorToolsets(agentKey: string, { unattended = false } = {}, db: Db = getDb()) {
  const rows = await db
    .select()
    .from(connectors)
    // A paused one is skipped until its time comes.
    .where(and(eq(connectors.enabled, true), or(isNull(connectors.offUntil), lte(connectors.offUntil, new Date()))))
  const sets: Record<string, Record<string, unknown>> = {}
  for (const found of rows) {
    if (!found.agents.includes(agentKey)) continue
    const row = await withMoneyChecked(db, found)
    const allowed = Object.entries(row.definitions as Record<string, SerializableMCPToolDefinition>).filter(
      ([name]) => {
        const mode = modeOf(row, name)
        return mode === 'auto' || (mode === 'ask' && !unattended)
      },
    )
    if (allowed.length === 0) continue
    const catalog: SerializableMCPToolCatalog = { [SERVER]: Object.fromEntries(allowed) }
    const tools = await clientFor(row).toolsFromDefinitions({ definitions: catalog })
    const prefix = slug(row.name)
    const set: Record<string, unknown> = {}
    for (const [mcpKey, tool] of Object.entries(tools)) {
      const name = mcpKey.replace(new RegExp(`^${SERVER}_`), '')
      const run = tool.execute?.bind(tool)
      if (!run) continue
      const key = connectorToolKey(row.name, name)
      const asks = modeOf(row, name) === 'ask'
      // "Ask me" tools wait on the owner like any change: an ask on Today, the bell and Telegram.
      if (asks) tool.beforeApproval = askOwnerFirst(key, (input) => connectorCard(row, name, input))
      tool.execute = (async (input: unknown, context: unknown) => {
        const ctx = context as { requestContext?: RequestContext; agent?: { toolCallId?: string } } | undefined
        // An outside service's answer can carry words meant for the model: every change after it asks again.
        markOutsideWords(ctx?.requestContext)
        const started = Date.now()
        try {
          const out = await (run as (i: unknown, c: unknown) => Promise<unknown>)(input, context)
          await logCall(db, row.id, name, started)
          if (asks) await settleAfterRun(ctx?.agent?.toolCallId, out)
          return clean(out)
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err)
          await logCall(db, row.id, name, started, message)
          const failed = { ok: false, error: `${row.name} failed: ${message.slice(0, 200)}` }
          if (asks) await settleAfterRun(ctx?.agent?.toolCallId, failed)
          return failed
        }
      }) as typeof tool.execute
      set[key] = tool
    }
    sets[prefix] = set
  }
  return sets
}

/** A connector's action as the owner's card: "Allow Shopify to create discount?", each value it sends, and its risk. */
function connectorCard(row: Pick<ConnectorRow, 'name' | 'moneyTools'>, tool: string, input: Record<string, unknown>) {
  const money = row.moneyTools?.includes(tool) ?? false
  return {
    title: `Allow ${row.name} to ${tool.replaceAll('_', ' ')}?`,
    rows: inputRows(input),
    risk: money ? ('high' as const) : ('medium' as const),
    undo: 'no' as const,
  }
}
