import { AsyncLocalStorage } from 'node:async_hooks'
import { RequestContext } from '@mastra/core/request-context'
import { createTool } from '@mastra/core/tools'
import { MCPServer } from '@mastra/mcp'
import { z } from 'zod'
import { type AssistantContext, assistantTools } from './agents/shop-assistant.ts'
import { isChangeTool } from './change-tool.ts'
import { askShopAssistant } from './index.ts'

/** Who an MCP request acts as: the teammate who made the token, their role in its shop, and its scope. */
export type McpCaller = AssistantContext & { scope: 'read' | 'write' }

const caller = new AsyncLocalStorage<McpCaller>()

/** Runs an MCP request as the token's owner (the server also runs it inside the token's shop). */
export const runAsMcpCaller = <T>(who: McpCaller, fn: () => Promise<T>) => caller.run(who, fn)

function who() {
  const current = caller.getStore()
  if (!current) throw new Error('No MCP caller')
  return current
}

function contextFor(current: McpCaller) {
  const requestContext = new RequestContext<AssistantContext>()
  requestContext.set('userId', current.userId)
  requestContext.set('userName', current.userName)
  requestContext.set('role', current.role)
  return requestContext
}

type AnyTool = { id: string; description: string; inputSchema?: unknown; execute?: (...args: never[]) => unknown }

/**
 * One of the assistant's tools for outside agents: same checks, run as the token's owner. Their user can't tap our
 * Approve, so a change is previewed first (the same card the owner sees in the app) and made only with
 * confirmed=true.
 */
function expose(tool: AnyTool, write: boolean) {
  const schema = tool.inputSchema as z.ZodObject
  return createTool({
    id: tool.id,
    description: write
      ? `${tool.description} This changes the shop: call it with confirmed=false first, show your user the preview, and call again with confirmed=true only after they clearly agree.`
      : tool.description,
    inputSchema: write
      ? schema.extend({ confirmed: z.boolean().describe('false first, to preview; true only after your user agreed') })
      : schema,
    // Mastra's read/change tag: clients may run a look-up without asking, and ask before a change.
    mcp: { annotations: { readOnlyHint: !write } },
    execute: async (raw: unknown) => {
      const current = who()
      if (write && current.scope !== 'write') {
        return {
          ok: false,
          error:
            'This token can only look things up. Make a token with changes allowed in Settings → Claude & ChatGPT.',
        }
      }
      const { confirmed, ...input } = raw as { confirmed?: boolean }
      if (write && isChangeTool(tool)) {
        const checked = await tool.check(input as never)
        if ('error' in checked) return { ok: false, error: checked.error }
        if (!confirmed) return { ok: false, needsConfirmation: true, preview: checked.card }
      }
      const run = tool.execute as (
        input: unknown,
        context: { requestContext: RequestContext<AssistantContext> },
      ) => unknown
      return run(input, { requestContext: contextFor(current) })
    },
  })
}

const askShop = createTool({
  id: 'ask_shop',
  description:
    'Ask the shop’s own assistant a question in plain words, e.g. "How were sales this week?" or "Which chats are waiting?". It answers from live data. For changes, use the change tools.',
  inputSchema: z.object({ question: z.string().min(3).max(2000) }),
  execute: async ({ question }) => {
    const current = who()
    // Its own chat thread: an outside agent's questions stay apart from the owner's chats in the app and Telegram.
    const reply = await askShopAssistant([{ role: 'user', content: question }], { ...current, chat: 'mcp' })
    return { answer: reply.text }
  },
})

let server: MCPServer | undefined

/** The shop's MCP server: the assistant's tools and ask_shop, for Claude, ChatGPT, Hermes and other agents. */
export function shopMcpServer() {
  server ??= new MCPServer({
    id: 'shop',
    name: 'Shop',
    version: '1.0.0',
    description: 'Chats, customers, orders, sales, stock and social posts of one shop, with confirmed changes.',
    instructions:
      'You are connected to one shop as one of its teammates. Look things up freely. Before any change (stock, price, orders, AI switch, messaging a customer, a post), call the tool with confirmed=false, show the preview to your user, and only call with confirmed=true after a clear yes. Links in results are paths in the shop app.',
    tools: {
      ask_shop: askShop,
      ...Object.fromEntries(Object.values(assistantTools.read).map((t) => [t.id, expose(t as AnyTool, false)])),
      ...Object.fromEntries(Object.values(assistantTools.write).map((t) => [t.id, expose(t as AnyTool, true)])),
    },
  })
  return server
}
