import { RequestContext } from '@mastra/core/request-context'
import type { ToolHookContext } from '@mastra/core/tools'
import { and, asc, conversations, eq, getDb, messages, ne } from '@omni/db'
import type { TestChatTurn, TestToolMock } from '@omni/shared'
import { getMastra } from './index.ts'
import type { TrialChange } from './playbooks.ts'
import { type CheckChat, checkChat } from './skill-checks.ts'

type ChatMessage = { role: 'user'; content: string } | { role: 'assistant'; content: string }

const asMessages = (turns: TestChatTurn[]): ChatMessage[] =>
  turns.map((t) =>
    t.role === 'user' ? { role: 'user', content: t.content } : { role: 'assistant', content: t.content },
  )

/**
 * A chat up to the customer's message the AI answered last (or, with none answered, their last message): the turns
 * before it, what the shop said then, and the trace of that reply, whose lookups a test can serve back.
 */
export async function chatUpTo(conversationId: string) {
  const db = getDb()
  const [conversation] = await db
    .select({ contactId: conversations.contactId })
    .from(conversations)
    .where(eq(conversations.id, conversationId))
  if (!conversation) return null
  const rows = await db
    .select({ direction: messages.direction, content: messages.content, traceId: messages.aiTraceId })
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, conversationId),
        ne(messages.senderType, 'system'),
        eq(messages.isPrivate, false),
      ),
    )
    .orderBy(asc(messages.createdAt))
    .limit(60)
  const chat = rows
    .filter((m) => m.content.trim())
    .map((m) => ({ role: m.direction === 'inbound' ? ('user' as const) : ('assistant' as const), ...m }))
  let cut = chat.findLastIndex((m, i) => m.role === 'user' && chat[i + 1]?.role === 'assistant')
  if (cut < 0) cut = chat.findLastIndex((m) => m.role === 'user')
  const customer = chat[cut]
  if (!customer) return null
  return {
    contactId: conversation.contactId,
    turns: chat.slice(Math.max(0, cut - 19), cut + 1).map((m): TestChatTurn => ({ role: m.role, content: m.content })),
    customer: customer.content,
    before: chat[cut + 1]?.content ?? '',
    beforeTraceId: chat[cut + 1]?.traceId ?? null,
  }
}

/**
 * What the AI's lookups returned in a reply, from its trace: served back when a test reruns that chat, so the test
 * doesn't change when orders or stock do. Mastra's own trace store reads it (its tables aren't in the shop's walls).
 */
export async function toolMocksFromTrace(traceId: string | null): Promise<TestToolMock[]> {
  if (!traceId) return []
  const store = await getMastra().getStorage()?.getStore('observability')
  const trace = await store?.getTrace({ traceId }).catch(() => null)
  const spans = (trace?.spans ?? []) as {
    spanType: string
    entityName?: string | null
    name?: string
    input?: unknown
    output?: unknown
    startedAt: Date | string
  }[]
  return spans
    .filter((s) => s.spanType === 'tool_call' && s.entityName && s.output !== undefined)
    .sort((a, b) => new Date(a.startedAt).getTime() - new Date(b.startedAt).getTime())
    .slice(0, 20)
    .map((s) => ({ toolName: s.entityName as string, args: s.input ?? {}, output: s.output }))
}

/** Arguments compared the way Mastra's tool mocks do: the same keys and values, key order ignored. */
const stable = (v: unknown): string =>
  Array.isArray(v)
    ? `[${v.map(stable).join(',')}]`
    : v && typeof v === 'object'
      ? `{${Object.keys(v)
          .sort()
          .map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`)
          .join(',')}}`
      : JSON.stringify(v)

/**
 * In a replayed test, a lookup with a saved result returns it instead of running: first one called with the same
 * arguments, else the next unused one for that tool. Lookups without one run as usual (in test mode, which stops
 * anything that would send or change something).
 */
export function mockedTool({ toolName, input, context }: ToolHookContext) {
  const rc = (context as { requestContext?: RequestContext } | undefined)?.requestContext
  const mocks = rc?.get('toolMocks') as TestToolMock[] | undefined
  if (!rc || !mocks?.length) return undefined
  const used = (rc.get('toolMocksUsed') as Set<number> | undefined) ?? new Set<number>()
  const free = (m: TestToolMock, i: number) => !used.has(i) && m.toolName === toolName
  let at = mocks.findIndex((m, i) => free(m, i) && stable(m.args) === stable(input))
  if (at < 0) at = mocks.findIndex(free)
  if (at < 0) return undefined
  used.add(at)
  rc.set('toolMocksUsed', used)
  return { proceed: false as const, output: mocks[at]?.output }
}

/**
 * The sales AI's reply to a chat in test mode: nothing is sent, saved or ordered. With the chat's real customer,
 * lookups read what's there; a trial change (a suggestion being tried) and saved lookups apply to this run only.
 * Empty when the reply checks would stop it.
 */
export async function replyInTest(input: {
  turns: TestChatTurn[]
  contactId?: string | null
  conversationId?: string | null
  trial?: TrialChange
  toolMocks?: TestToolMock[]
}) {
  const history = asMessages(input.turns)
  const rc = new RequestContext<Record<string, unknown>>()
  rc.set('test', true)
  rc.set('photos', [])
  rc.set('chat', checkChat(history) satisfies CheckChat)
  if (input.trial) rc.set('trial', input.trial)
  if (input.toolMocks?.length) rc.set('toolMocks', input.toolMocks)
  if (input.contactId) rc.set('contactId', input.contactId)
  if (input.conversationId) rc.set('conversationId', input.conversationId)
  try {
    return (await getMastra().getAgentById('sales-draft').generate(history, { requestContext: rc })).text.trim()
  } catch {
    // The reply checks stopped it: a person would take over.
    return ''
  }
}
