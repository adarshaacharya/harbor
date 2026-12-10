import type { RealtimeEvent } from '@harbor/shared'
import { useQueryClient } from '@tanstack/react-query'
import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from 'react'
import { useCurrentUser } from '@/hooks/use-current-user'
import { invalidateConversations } from '@/lib/api'
import { getShopId } from '@/lib/shop'
import { clearAiReplying, setAiReplying } from './ai-replying'

const MAX_BACKOFF_MS = 15_000

type ChangeEvent = Extract<RealtimeEvent, { type: 'change' }>
type Listener = (event: ChangeEvent) => void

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
 * One /ws connection for the signed-in app. Each change refetches the queries it affects.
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
        if (event.type !== 'change') return
        if (event.table === 'notifications') {
          if (event.userId !== me.current) return
          void queryClient.invalidateQueries({ queryKey: ['notifications'] })
        } else if (event.table === 'orders') {
          void queryClient.invalidateQueries({ queryKey: ['orders'] })
        } else if (event.table === 'contacts') {
          void queryClient.invalidateQueries({ queryKey: ['contacts', event.id] })
          void queryClient.invalidateQueries({ queryKey: ['conversation-list'] })
        } else {
          invalidateConversations(queryClient)
          if (event.table === 'messages' && event.conversationId) {
            void queryClient.invalidateQueries({ queryKey: ['messages', event.conversationId] })
          }
        }
        for (const listener of listeners) listener(event)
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
      socket?.close()
    }
  }, [queryClient, listeners])

  return <RealtimeContext.Provider value={{ connected, subscribe }}>{children}</RealtimeContext.Provider>
}
