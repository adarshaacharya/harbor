import { writeFileSync } from 'node:fs'
import { contacts, conversations, getDb, inArray, inboxes, inShop, messages, sql } from '@harbor/db'
import { log } from '@harbor/log'
import { Mastra } from '@mastra/core'
import { Agent } from '@mastra/core/agent'
import { InMemoryStore } from '@mastra/core/storage'
import { createTool } from '@mastra/core/tools'
import { Memory } from '@mastra/memory'
import { MockLanguageModelV3 } from 'ai/test'
import { z } from 'zod'
import { syncChat } from '../src/chat-memory.ts'
import { joinedReply, joinRunningReply, oneReplyAtATime, replyRunning, whileReplying } from '../src/join-reply.ts'

/**
 * Messages that join a reply in progress, with no AI, in the dev shop on a made-up customer (removed afterwards):
 *   - "actually make it red" sent while the reply is looking something up joins it: the model's next call reads it,
 *     one reply comes out, and the message is marked answered so its own reply job stops;
 *   - the chat's memory then holds each customer message once, under our message id;
 *   - a message sent once the reply is written, or with no reply running, doesn't join (the usual path answers it);
 *   - a chat's reply jobs run one after another while other chats' run side by side.
 * A scripted model stands in for the AI. Writes join-reply.report.json.
 *
 *   pnpm --filter @harbor/ai check:join-reply
 */
const results: { check: string; ok: boolean; detail: string }[] = []
const check = (name: string, ok: boolean, detail = '') => {
  results.push({ check: name, ok, detail })
  log.info(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}

const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 5, text: 5, reasoning: 0 },
}
/** What the model was sent on each call, and whether its first call asks for a lookup. */
let prompts: string[] = []
let lookFirst = true
const model = new MockLanguageModelV3({
  doGenerate: async (options) => {
    const step = prompts.length
    prompts.push(JSON.stringify(options.prompt))
    const content =
      lookFirst && step === 0
        ? [{ type: 'tool-call' as const, toolCallId: 'c0', toolName: 'look-up', input: '{"q":"shirt"}' }]
        : [{ type: 'text' as const, text: `Reply ${step}` }]
    return {
      content,
      finishReason: {
        unified: content[0]?.type === 'text' ? ('stop' as const) : ('tool-calls' as const),
        raw: undefined,
      },
      usage,
      warnings: [],
    }
  },
})

/** Holds the lookup (or the reply's last check) open until the check lets it go. */
const gate = () => {
  let open = () => {}
  let reached = () => {}
  const opened = new Promise<void>((r) => (open = r))
  const arrived = new Promise<void>((r) => (reached = r))
  const wait = () => {
    reached()
    return opened
  }
  return { open, arrived, wait }
}
const lookup = gate()
let lastCheck: ReturnType<typeof gate> | null = null
const agent = new Agent({
  id: 'join-check',
  name: 'Join check',
  instructions: 'Help the customer.',
  model,
  tools: {
    'look-up': createTool({
      id: 'look-up',
      description: 'Look something up',
      inputSchema: z.object({ q: z.string() }),
      execute: async () => {
        await lookup.wait()
        return { found: 'blue shirt, red shirt' }
      },
    }),
  },
  // Stands in for ReplyGuard: work after the reply is written, when a new message can no longer join.
  outputProcessors: [
    {
      id: 'last-check',
      processOutputResult: async ({ messages: out }) => {
        await lastCheck?.wait()
        return out
      },
    },
  ],
  memory: new Memory({ options: { lastMessages: 20 } }),
})
new Mastra({ agents: { agent }, storage: new InMemoryStore(), logger: false })

const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(sql`select shop_id as id from ai_settings limit 1`)
const shop = shops[0]
if (!shop) throw new Error('No shop in the dev database')

await inShop(shop.id, async () => {
  const [inbox] = await db.select({ id: inboxes.id }).from(inboxes).limit(1)
  if (!inbox) throw new Error('The dev shop needs an inbox')
  const contactIds: string[] = []
  const chatIds: string[] = []
  const memory = await agent.getMemory()
  if (!memory) throw new Error('No memory')

  const customer = async () => {
    const [c] = await db.insert(contacts).values({ name: 'Mina (join-reply check)' }).returning({ id: contacts.id })
    if (!c) throw new Error('No contact')
    contactIds.push(c.id)
    const [chat] = await db
      .insert(conversations)
      .values({ inboxId: inbox.id, contactId: c.id })
      .returning({ id: conversations.id })
    if (!chat) throw new Error('No chat')
    chatIds.push(chat.id)
    return { contactId: c.id, conversationId: chat.id }
  }
  const says = async (chat: { conversationId: string }, content: string) => {
    const [m] = await db
      .insert(messages)
      .values({
        conversationId: chat.conversationId,
        direction: 'inbound',
        senderType: 'contact',
        status: 'received',
        content,
      })
      .returning({ id: messages.id })
    if (!m) throw new Error('No message')
    return m.id
  }
  /** The reply job's run: the chat synced into memory, then the agent on the newest message. */
  const reply = async (chat: { contactId: string; conversationId: string }, firstId: string, first: string) => {
    await syncChat(db, memory, chat.conversationId, chat.contactId)
    return whileReplying(chat.conversationId, agent, () =>
      agent.generate([{ id: firstId, role: 'user', content: first }], {
        memory: { thread: chat.conversationId, resource: chat.contactId },
      }),
    )
  }

  try {
    // 1. "Actually make it red" while the reply looks up shirts.
    const mina = await customer()
    const blue = await says(mina, 'Blue shirt please')
    prompts = []
    const running = reply(mina, blue, 'Blue shirt please')
    await lookup.arrived
    check('a reply being written is known', replyRunning(mina.conversationId))
    const red = await says(mina, 'Actually make it red')
    const took = await joinRunningReply({ ...mina, messageId: red, text: 'Actually make it red' })
    lookup.open()
    const { result, joined } = await running
    check('a message sent mid-reply joins it', took)
    check(
      'the model’s next call reads it',
      prompts.length === 2 && Boolean(prompts[1]?.includes('Actually make it red')),
      `${prompts.length} calls`,
    )
    check('one reply comes out', result.text === 'Reply 1', result.text)
    check('the reply says which messages it took in', joined.length === 1 && joined[0] === red, JSON.stringify(joined))
    check('the joined message’s own job has nothing to do', joinedReply(red) && !joinedReply(blue))
    check('no reply is running afterwards', !replyRunning(mina.conversationId))

    // 2. Memory holds each customer message once, under our id, after the next sync.
    await syncChat(db, memory, mina.conversationId, mina.contactId)
    const { messages: thread } = await memory.recall({ threadId: mina.conversationId, perPage: false })
    const reds = thread.filter((m) => JSON.stringify(m.content).includes('Actually make it red'))
    check(
      'memory keeps the joined message once, under its chat id',
      reds.length === 1 && reds[0]?.id === red && !thread.some((m) => m.role === ('signal' as string)),
      thread.map((m) => `${m.role}:${m.id === red ? 'red' : m.id.slice(0, 6)}`).join(' '),
    )

    // 3. Too late: the reply is written and only its last check runs.
    const ravi = await customer()
    const hi = await says(ravi, 'Do you have kurtas?')
    prompts = []
    lookFirst = false
    lastCheck = gate()
    const late = reply(ravi, hi, 'Do you have kurtas?')
    await lastCheck.arrived
    const after = await says(ravi, 'In blue?')
    const tookLate = await joinRunningReply({ ...ravi, messageId: after, text: 'In blue?' })
    lastCheck.open()
    const lateRun = await late
    lastCheck = null
    check(
      'a message sent after the reply is written doesn’t join (its own job answers)',
      !tookLate && lateRun.joined.length === 0 && !joinedReply(after),
    )
    const idle = await joinRunningReply({ ...ravi, messageId: after, text: 'In blue?' })
    check('with no reply running, nothing joins', !idle)

    // 4. One reply at a time per chat; other chats side by side.
    const order: string[] = []
    const job = (name: string, ms: number) => async () => {
      order.push(`${name} start`)
      await new Promise((r) => setTimeout(r, ms))
      order.push(`${name} end`)
    }
    await Promise.all([
      oneReplyAtATime('chat-a', job('a1', 60)),
      oneReplyAtATime('chat-a', job('a2', 10)),
      oneReplyAtATime('chat-b', job('b1', 10)),
    ])
    check(
      'a chat’s replies wait for each other; other chats don’t wait',
      order.indexOf('a2 start') > order.indexOf('a1 end') && order.indexOf('b1 end') < order.indexOf('a1 end'),
      order.join(', '),
    )
  } finally {
    if (chatIds.length) {
      await db.delete(messages).where(inArray(messages.conversationId, chatIds))
      await db.delete(conversations).where(inArray(conversations.id, chatIds))
    }
    if (contactIds.length) await db.delete(contacts).where(inArray(contacts.id, contactIds))
  }
})

writeFileSync(new URL('./join-reply.report.json', import.meta.url), `${JSON.stringify(results, null, 2)}\n`)
const failed = results.filter((r) => !r.ok).length
log.info(`${results.length - failed}/${results.length} passed`)
process.exit(failed ? 1 : 0)
