import { REPLYING_FOR_MS } from '@harbor/shared'
import { useSyncExternalStore } from 'react'

/**
 * Chats the AI is writing a reply in right now, from the worker's live signals (realtime-provider). A chat clears on
 * the stop signal, or by itself after `REPLYING_FOR_MS` if that never comes.
 */
const replying = new Map<string, ReturnType<typeof setTimeout>>()
const listeners = new Set<() => void>()
let version = 0

function changed() {
  version += 1
  for (const listener of listeners) listener()
}

export function setAiReplying(conversationId: string, on: boolean) {
  clearTimeout(replying.get(conversationId))
  if (on) {
    replying.set(
      conversationId,
      setTimeout(() => setAiReplying(conversationId, false), REPLYING_FOR_MS),
    )
  } else if (!replying.delete(conversationId)) {
    return
  }
  changed()
}

/** Forgets every chat, when the connection drops; the server sends the live ones again on reconnect. */
export function clearAiReplying() {
  if (replying.size === 0) return
  for (const timer of replying.values()) clearTimeout(timer)
  replying.clear()
  changed()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

/** Whether the AI is writing a reply in this chat right now. */
export function useAiReplying(conversationId: string | undefined) {
  useSyncExternalStore(subscribe, () => version)
  return conversationId ? replying.has(conversationId) : false
}
