import { assertPublicUrl, UnsafeUrlError } from '@harbor/connectors'
import {
  aiToolCalls,
  aiTools,
  type Db,
  decryptSecret,
  eq,
  getCustomerProfile,
  getDb,
  getPermissions,
  requestApproval,
} from '@harbor/db'
import {
  type AiToolAgent,
  type AiToolParam,
  type AiToolTestResult,
  type ApprovalCard,
  riskOfKind,
  undoOfKind,
} from '@harbor/shared'
import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { askOwnerFirst, inputRows, settleAfterRun } from './owner-asks.ts'

const TIMEOUT_MS = 10_000
const MAX_RESPONSE_BYTES = 200_000
/** What the AI gets back; long responses are cut, it only needs the useful part. */
const MAX_FOR_AI = 4_000

type ToolRow = typeof aiTools.$inferSelect
export type CustomerFacts = { name?: string | null; phone?: string | null; email?: string | null }

/** Fills {param} and {customer.x}. Inputs are URL-encoded so they cannot change the path or add query keys. */
function fill(template: string, input: Record<string, unknown>, customer: CustomerFacts, encode: boolean) {
  return template.replace(/\{([a-z][a-zA-Z0-9_.]*)\}/g, (match, key: string) => {
    const value = key.startsWith('customer.') ? customer[key.slice(9) as keyof CustomerFacts] : input[key]
    if (value === undefined || value === null) return match.startsWith('{customer.') ? '' : match
    if (!encode) return String(value)
    // encodeURIComponent leaves "." alone, and a lone "." or ".." would still climb the path.
    const encoded = encodeURIComponent(String(value))
    return /^\.+$/.test(encoded) ? encoded.replaceAll('.', '%2E') : encoded
  })
}

function authHeaders(tool: Pick<ToolRow, 'auth' | 'authHeader'>, secret: string | null): Record<string, string> {
  if (!secret || tool.auth === 'none') return {}
  if (tool.auth === 'bearer') return { Authorization: `Bearer ${secret}` }
  if (tool.auth === 'basic') return { Authorization: `Basic ${Buffer.from(secret).toString('base64')}` }
  return { [tool.authHeader || 'X-Api-Key']: secret }
}

/**
 * Calls a custom tool's API: public https hosts only, no redirects, a 10 s limit and a capped response.
 * GET puts inputs not used in the URL into the query string; POST sends them as a JSON body.
 */
export async function callTool(
  tool: Pick<ToolRow, 'method' | 'url' | 'params' | 'auth' | 'authHeader'>,
  secret: string | null,
  input: Record<string, unknown>,
  customer: CustomerFacts,
): Promise<AiToolTestResult> {
  const started = Date.now()
  const done = (r: Omit<AiToolTestResult, 'durationMs'>) => ({ ...r, durationMs: Date.now() - started })
  try {
    const url = await assertPublicUrl(fill(tool.url, input, customer, true), { httpsOnly: true })
    const inUrl = new Set([...tool.url.matchAll(/\{([a-z][a-z0-9_]*)\}/g)].map((m) => m[1]))
    const rest = Object.fromEntries(Object.entries(input).filter(([k, v]) => !inUrl.has(k) && v !== undefined))
    if (tool.method === 'GET') for (const [k, v] of Object.entries(rest)) url.searchParams.set(k, String(v))
    const res = await fetch(url, {
      method: tool.method,
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        Accept: 'application/json, text/plain;q=0.9',
        'User-Agent': 'Harbor-AI-Tool/1.0',
        ...(tool.method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
        ...authHeaders(tool, secret),
      },
      body: tool.method === 'POST' ? JSON.stringify(rest) : undefined,
    })
    if (res.status >= 300 && res.status < 400) {
      return done({ ok: false, status: res.status, body: '', error: 'The API redirected; use its final address' })
    }
    const buffer = await res.arrayBuffer()
    if (buffer.byteLength > MAX_RESPONSE_BYTES) {
      return done({ ok: false, status: res.status, body: '', error: 'The response was too large' })
    }
    const body = new TextDecoder().decode(buffer)
    return done({ ok: res.ok, status: res.status, body, error: res.ok ? null : `The API answered ${res.status}` })
  } catch (err) {
    const message =
      err instanceof UnsafeUrlError
        ? err.message
        : err instanceof Error && err.name === 'TimeoutError'
          ? 'The API took longer than 10 seconds'
          : 'Could not reach the API'
    return done({ ok: false, status: null, body: '', error: message })
  }
}

const zodFor = (p: AiToolParam) => {
  const base = p.type === 'number' ? z.number() : p.type === 'boolean' ? z.boolean() : z.string().max(500)
  const described = base.describe(p.description)
  return p.required ? described : described.optional()
}

/** A tool id the model accepts: letters, digits, dashes. */
const toolKey = (row: ToolRow) =>
  `custom-${
    row.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40) || row.id.slice(0, 8)
  }`

type RunContext = { requestContext?: { get(key: string): unknown } }

/** Calls a tool and logs the call, for the call list and the tool's health on its settings page. */
async function runAndLog(
  db: Db,
  row: ToolRow,
  params: Record<string, unknown>,
  customer: CustomerFacts,
  conversationId: unknown,
) {
  const secret = row.secretEncrypted ? decryptSecret(row.secretEncrypted) : null
  const result = await callTool(row, secret, params, customer)
  await db.insert(aiToolCalls).values({
    toolId: row.id,
    conversationId: typeof conversationId === 'string' ? conversationId : null,
    input: params,
    ok: result.ok,
    status: result.status,
    durationMs: result.durationMs,
    error: result.error,
  })
  return {
    ok: result.ok,
    status: result.status,
    result: result.body.slice(0, MAX_FOR_AI),
    ...(result.error ? { error: result.error } : {}),
  }
}

const outputSchema = z.object({
  ok: z.boolean(),
  status: z.number().nullable(),
  result: z.string(),
  error: z.string().optional(),
})

/** The shop's own API tools this agent may use: the sales agent in customer chats, or the operations agent. */
async function toolRows(db: Db, agent: AiToolAgent) {
  const permissions = await getPermissions(db)
  const rows = (await db.select().from(aiTools).where(eq(aiTools.enabled, true)).limit(20)).filter(
    // AI permissions: "never" hides the shop's action tools from the AI.
    (row) => row.agents.includes(agent) && (row.kind !== 'action' || permissions.customActions !== 'never'),
  )
  return { rows, permissions }
}

/**
 * The operations agent's use of the shop's own API tools: lookups run on their own; an action pauses on a card
 * for the owner's Approve (Mastra tool approval), showing what it will send.
 */
export async function ownerCustomTools(db: Db = getDb(), options: { unattended?: boolean } = {}) {
  const { rows: all } = await toolRows(db, 'assistant')
  // A routine has nobody to approve an action, so it gets the lookups only.
  const rows = options.unattended ? all.filter((r) => r.kind === 'lookup') : all
  return Object.fromEntries(
    rows.map((row) => {
      const key = toolKey(row)
      const shape: Record<string, z.ZodType> = Object.fromEntries(row.params.map((p) => [p.name, zodFor(p)]))
      const tool = createTool({
        id: key,
        description: row.description,
        inputSchema: z.object(shape),
        outputSchema,
        ...(row.kind === 'action'
          ? {
              requireApproval: true,
              // Waiting on the owner like any change: an ask on Today, the bell and Telegram.
              beforeApproval: askOwnerFirst(key, (input) => actionCard(row.name, input)),
              transform: {
                display: {
                  input: ({ input }: { input?: Record<string, unknown> }) => input && actionCard(row.name, input),
                },
              },
            }
          : {}),
        execute: async (input: Record<string, unknown>, context) => {
          const result = await runAndLog(db, row, input, {}, null)
          if (row.kind === 'action') await settleAfterRun(context?.agent?.toolCallId, result)
          return result
        },
      })
      return [key, tool]
    }),
  )
}

/**
 * The sales agent's use of the shop's own API tools in customer chats. An action needs the customer's clear yes,
 * and, on "Ask me", a teammate's approval.
 */
export async function customTools(db: Db = getDb()) {
  const { rows, permissions } = await toolRows(db, 'sales')
  return Object.fromEntries(
    rows.map((row) => {
      const shape: Record<string, z.ZodType> = Object.fromEntries(row.params.map((p) => [p.name, zodFor(p)]))
      if (row.kind === 'action') {
        shape.customerConfirmed = z
          .boolean()
          .describe('true only after the customer clearly agreed to this action in this chat')
      }
      const key = toolKey(row)
      const tool = createTool({
        id: key,
        description: `${row.description}${row.kind === 'action' ? ' This changes something for the customer: explain what will happen and get their clear yes before calling it.' : ''}`,
        inputSchema: z.object(shape),
        outputSchema,
        execute: async (input: Record<string, unknown>, context: RunContext) => {
          const get = (k: string) => context.requestContext?.get(k)
          const test = get('test') === true
          const { customerConfirmed, ...params } = input
          if (row.kind === 'action' && customerConfirmed !== true) {
            return { ok: false, status: null, result: '', error: 'Ask the customer to confirm first' }
          }
          if (test && row.kind === 'action') {
            return { ok: true, status: null, result: '(test run: the action was not sent)' }
          }
          const chat = get('conversationId')
          // "Ask me": a teammate approves the call; the AI tells the customer it is being confirmed.
          if (row.kind === 'action' && permissions.customActions === 'ask' && typeof chat === 'string') {
            const shown = Object.entries(params)
              .map(([k, v]) => `${k}: ${String(v)}`)
              .join(', ')
            await requestApproval(db, {
              kind: 'custom_action',
              conversationId: chat,
              summary: `Run “${row.name}”${shown ? ` (${shown})` : ''}`,
              payload: { toolId: row.id, input: params },
            })
            return {
              ok: false,
              status: null,
              result: '',
              error:
                'A teammate is confirming this now. Tell the customer it will be done shortly; do not call it again.',
            }
          }
          const contactId = get('contactId')
          const profile = typeof contactId === 'string' ? await getCustomerProfile(db, contactId) : undefined
          return runAndLog(db, row, params, { name: profile?.name, phone: profile?.phone, email: profile?.email }, chat)
        },
      })
      return [key, tool]
    }),
  )
}

/** What an owner's action will do, as its card: its name and each value it sends. Medium risk, like any action. */
const actionCard = (name: string, input: Record<string, unknown>): ApprovalCard => ({
  title: `${name}?`,
  rows: inputRows(input),
  risk: riskOfKind('custom_action'),
  undo: undoOfKind('custom_action'),
})
