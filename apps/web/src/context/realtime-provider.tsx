import type { RealtimeEvent } from '@harbor/shared'
import { Batcher } from '@tanstack/react-pacer'
import { type QueryKey, useQueryClient } from '@tanstack/react-query'
import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from 'react'
import { useCurrentUser } from '@/hooks/use-current-user'
import { invalidateConversations } from '@/lib/api'
import { refreshChats, refreshMessages } from '@/lib/live-cache'
import { getShopId } from '@/lib/shop'
import { clearAiReplying, setAiReplying } from './ai-replying'

const MAX_BACKOFF_MS = 15_000
/** Live changes arriving this close together refetch once. */
const BATCH_MS = 100
const BATCH_MAX = 200

type ChangeEvent = Extract<RealtimeEvent, { type: 'change' }>
type Listener = (event: ChangeEvent) => void

/** The queries a change makes stale; none when it isn't for this user. Chats and messages are patched instead. */
function staleKeys(event: ChangeEvent, me: string | undefined): QueryKey[] | null {
  if (event.table === 'notifications') return event.userId === me ? [['notifications']] : null
  if (event.table === 'orders') return [['orders']]
  if (event.table === 'contacts') return [['contacts', event.id], ['conversation-list']]
  return []
}

/** The chats a burst changed, and per chat the messages it added or changed. */
function touched(events: ChangeEvent[]) {
  const chats = new Set<string>()
  const messages = new Map<string, Set<string>>()
  for (const event of events) {
    if (event.table === 'conversations') chats.add(event.id)
    if (event.table === 'messages' && event.conversationId) {
      chats.add(event.conversationId)
      const ids = messages.get(event.conversationId) ?? new Set()
      messages.set(event.conversationId, ids.add(event.id))
    }
  }
  return { chats, messages }
}

const RealtimeContext = createContext({
  connected: false,
  subscribe: (_listener: Listener) => () => {},
})

/** Whether the live update socket is connected, for status badges. */
export const useRealtimeStatus = () => useContext(RealtimeContext)

/** Runs `listener` for every live change, after the provider has refreshed the affected queries. */
export function useRealtimeEvents(listener: Listener) {
  const { subscribe } = useContext(RealtimeContext)
  const latest = useRef(listener)
  latest.current = listener
  useEffect(() => subscribe((event) => latest.current(event)), [subscribe])
}

/**
 * One /ws connection for the signed-in app. Changed chats and messages are fetched by id and patched into the cached
 * lists; other changes refetch the queries they affect. Either way, once per burst.
 * Reconnects with exponential backoff and refetches everything after a reconnect, in case events were missed.
 */
export function RealtimeProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()
  const [connected, setConnected] = useState(false)
  const userId = useCurrentUser()?.id
  const me = useRef(userId)
  me.current = userId
  const [listeners] = useState(() => new Set<Listener>())
  const [subscribe] = useState(() => (listener: Listener) => {
    listeners.add(listener)
    return () => void listeners.delete(listener)
  })

  useEffect(() => {
    let socket: WebSocket | undefined
    let retry: ReturnType<typeof setTimeout> | undefined
    let attempts = 0
    let closed = false

    // A burst (the AI sending several messages, an import touching many orders) is handled once.
    const changes = new Batcher<ChangeEvent>(
      (events) => {
        const keys = new Map<string, QueryKey>()
        const relevant = events.filter((event) => {
          const stale = staleKeys(event, me.current)
          for (const key of stale ?? []) keys.set(JSON.stringify(key), key)
          return stale !== null
        })
        for (const queryKey of keys.values()) void queryClient.invalidateQueries({ queryKey })
        const { chats, messages } = touched(relevant)
        for (const [conversationId, ids] of messages) void refreshMessages(queryClient, conversationId, ids)
        void refreshChats(queryClient, chats)
        for (const event of relevant) for (const listener of listeners) listener(event)
      },
      { key: 'live-changes', wait: BATCH_MS, maxSize: BATCH_MAX },
    )

    function connect() {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
      socket = new WebSocket(`${protocol}//${window.location.host}/ws?shop=${encodeURIComponent(getShopId() ?? '')}`)

      socket.onopen = () => {
        if (attempts > 0) {
          invalidateConversations(queryClient)
          void queryClient.invalidateQueries({ queryKey: ['messages'] })
          void queryClient.invalidateQueries({ queryKey: ['orders'] })
          void queryClient.invalidateQueries({ queryKey: ['notifications'] })
        }
        attempts = 0
        setConnected(true)
      }

      socket.onmessage = (message) => {
        const event = JSON.parse(message.data) as RealtimeEvent
        if (event.type === 'replying') return setAiReplying(event.conversationId, event.on)
        if (event.type === 'change') changes.addItem(event)
      }

      socket.onclose = () => {
        setConnected(false)
        clearAiReplying()
        if (closed) return
        attempts += 1
        retry = setTimeout(connect, Math.min(1000 * 2 ** attempts, MAX_BACKOFF_MS))
      }
    }

    connect()
    return () => {
      closed = true
      clearTimeout(retry)
      changes.clear()
      socket?.close()
    }
  }, [queryClient, listeners])

  return <RealtimeContext.Provider value={{ connected, subscribe }}>{children}</RealtimeContext.Provider>
}
