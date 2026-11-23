import type { Agent } from '@mastra/core/agent'

/**
 * Customer messages that join a reply still being written ("blue shirt please", then "actually make it red"): the
 * running reply takes the new message in and the model reads it at its next step (Mastra's `sendMessage`), instead
 * of the reply being thrown away and run again. LangGraph calls this double texting; Mastra's signals do the joining.
 *
 * Runs are tracked in this process: Mastra's default PubSub reaches only runs here, and the worker writes replies
 * and takes in customer messages in one process. When a message can't join (no reply running, or the reply is
 * already written), the chat goes the usual way: its own reply job answers everything.
 */

/** Replies being written now, by chat: the agent writing it and the messages it took in. */
const running = new Map<string, { agent: Agent; took: Set<string> }>()
/** Messages a reply took in, so their own reply job doesn't answer them again; kept a while after the reply. */
const joined = new Map<string, number>()
const JOINED_FOR_MS = 30 * 60_000

/** Marks a chat's reply as being written while `run` runs, and says which messages joined it. */
export async function whileReplying<T>(conversationId: string, agent: Agent, run: () => Promise<T>) {
  // Another run on the same chat already owns the marker: this one doesn't take messages in.
  if (running.has(conversationId)) return { result: await run(), joined: [] as string[] }
  const took = new Set<string>()
  running.set(conversationId, { agent, took })
  try {
    return { result: await run(), joined: [...took] }
  } finally {
    running.delete(conversationId)
  }
}

/** Whether a reply is being written on this chat now, in this process. */
export const replyRunning = (conversationId: string) => running.has(conversationId)

/**
 * Hands a customer's text to the reply being written on their chat. True when the reply took it in; false when
 * none is running or it's past its last step, and the message goes the usual way.
 */
export async function joinRunningReply(input: {
  conversationId: string
  contactId: string
  messageId: string
  text: string
}) {
  const reply = running.get(input.conversationId)
  if (!reply) return false
  const sent = reply.agent.sendMessage(
    { contents: input.text, metadata: { joinedMessageId: input.messageId } },
    { resourceId: input.contactId, threadId: input.conversationId, ifIdle: { behavior: 'discard' } },
  )
  const { action } = await sent.accepted
  if (action !== 'deliver') return false
  reply.took.add(input.messageId)
  joined.set(input.messageId, Date.now() + JOINED_FOR_MS)
  return true
}

/** Whether a reply already took this message in (its own reply job then has nothing to do). */
export function joinedReply(messageId: string) {
  const now = Date.now()
  for (const [id, until] of joined) if (until < now) joined.delete(id)
  return joined.has(messageId)
}

/** Each chat's reply job, running or waiting: a chat's jobs run one after another. */
const chatTurns = new Map<string, Promise<unknown>>()

/**
 * Runs `job` after the chat's earlier reply jobs, so a chat never has two replies written at once while other chats
 * are answered side by side. A message sent mid-reply joins it or waits for it.
 */
export function oneReplyAtATime<T>(conversationId: string, job: () => Promise<T>): Promise<T> {
  const turn = (chatTurns.get(conversationId) ?? Promise.resolve()).catch(() => undefined).then(job)
  chatTurns.set(conversationId, turn)
  void turn
    .catch(() => undefined)
    .finally(() => {
      if (chatTurns.get(conversationId) === turn) chatTurns.delete(conversationId)
    })
  return turn
}
