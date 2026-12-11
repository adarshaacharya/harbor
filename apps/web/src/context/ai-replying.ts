import { REPLYING_FOR_MS } from '@harbor/shared'
import { createStore, useSelector } from '@tanstack/react-store'

/**
 * Chats the AI is writing a reply in right now, from the worker's live signals (realtime-provider). A chat clears on
 * the stop signal, or by itself after `REPLYING_FOR_MS` if that never comes.
 */
const replying = createStore(new Set<string>() as ReadonlySet<string>)
const timers = new Map<string, ReturnType<typeof setTimeout>>()

export function setAiReplying(conversationId: string, on: boolean) {
  clearTimeout(timers.get(conversationId))
  if (on)
    timers.set(
      conversationId,
      setTimeout(() => setAiReplying(conversationId, false), REPLYING_FOR_MS),
    )
  else timers.delete(conversationId)
  if (replying.state.has(conversationId) === on) return
  replying.setState((prev) => {
    const next = new Set(prev)
    if (on) next.add(conversationId)
    else next.delete(conversationId)
    return next
  })
}

/** Forgets every chat, when the connection drops; the server sends the live ones again on reconnect. */
export function clearAiReplying() {
  for (const timer of timers.values()) clearTimeout(timer)
  timers.clear()
  if (replying.state.size > 0) replying.setState(() => new Set<string>())
}

/** Whether the AI is writing a reply in this chat right now; re-renders only when that chat changes. */
export const useAiReplying = (conversationId: string | undefined) =>
  useSelector(replying, (chats) => (conversationId ? chats.has(conversationId) : false))
