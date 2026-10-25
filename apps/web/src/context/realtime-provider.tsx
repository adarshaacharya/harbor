import type { RealtimeEvent } from '@omni/shared'
import { useQueryClient } from '@tanstack/react-query'
import { createContext, type ReactNode, useContext, useEffect, useState } from 'react'
import { invalidateConversations } from '@/lib/api'

const MAX_BACKOFF_MS = 15_000

const RealtimeContext = createContext({ connected: false })

/** Whether the live update socket is connected, for status badges. */
export const useRealtimeStatus = () => useContext(RealtimeContext)

/**
 * One /ws connection for the signed-in app. Each change refetches the queries it affects.
 * Reconnects with exponential backoff and refetches everything after a reconnect, in case events were missed.
 */
export function RealtimeProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()
  const [connected, setConnected] = useState(false)

  useEffect(() => {
    let socket: WebSocket | undefined
    let retry: ReturnType<typeof setTimeout> | undefined
    let attempts = 0
    let closed = false

    function connect() {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
      socket = new WebSocket(`${protocol}//${window.location.host}/ws`)

      socket.onopen = () => {
        if (attempts > 0) {
          invalidateConversations(queryClient)
          void queryClient.invalidateQueries({ queryKey: ['messages'] })
          void queryClient.invalidateQueries({ queryKey: ['orders'] })
        }
        attempts = 0
        setConnected(true)
      }

      socket.onmessage = (message) => {
        const event = JSON.parse(message.data) as RealtimeEvent
        if (event.type !== 'change') return
        if (event.table === 'orders') {
          void queryClient.invalidateQueries({ queryKey: ['orders'] })
          return
        }
        if (event.table === 'contacts') {
          void queryClient.invalidateQueries({ queryKey: ['contacts', event.id] })
          void queryClient.invalidateQueries({ queryKey: ['conversation-list'] })
          return
        }
        invalidateConversations(queryClient)
        if (event.table === 'messages' && event.conversationId) {
          void queryClient.invalidateQueries({ queryKey: ['messages', event.conversationId] })
        }
      }

      socket.onclose = () => {
        setConnected(false)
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
  }, [queryClient])

  return <RealtimeContext.Provider value={{ connected }}>{children}</RealtimeContext.Provider>
}
