import type { RealtimeEvent } from '@omni/shared'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'

const MAX_BACKOFF_MS = 15_000

/**
 * Subscribes to /ws and refetches the conversation list and the affected thread on every change.
 * Reconnects with exponential backoff and refetches everything after a reconnect, in case events were missed.
 */
export function useRealtime() {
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
        if (attempts > 0) void queryClient.invalidateQueries({ queryKey: ['conversations'] })
        attempts = 0
        setConnected(true)
      }

      socket.onmessage = (message) => {
        const event = JSON.parse(message.data) as RealtimeEvent
        if (event.type !== 'change') return
        if (event.table === 'contacts') {
          void queryClient.invalidateQueries({ queryKey: ['contacts', event.id] })
          void queryClient.invalidateQueries({ queryKey: ['conversations'], exact: true })
          return
        }
        void queryClient.invalidateQueries({ queryKey: ['conversations'], exact: true })
        if (event.table === 'messages' && event.conversationId) {
          void queryClient.invalidateQueries({ queryKey: ['conversations', event.conversationId, 'messages'] })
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

  return { connected }
}
