import { log } from '@harbor/log'
import { REALTIME_CHANNEL, REPLYING_FOR_MS, type RealtimeEvent } from '@harbor/shared'
import type { WSContext } from 'hono/ws'
import pg from 'pg'

const PING_INTERVAL_MS = 25_000
const RECONNECT_DELAY_MS = 2_000

/**
 * Listens on the Postgres NOTIFY channel with one dedicated connection and fans each event
 * out to every connected browser.
 */
export function createRealtimeHub(connectionString: string, onChange?: (event: RealtimeEvent) => void) {
  // Each browser hears only the shop its tab is on.
  const sockets = new Map<WSContext, string | undefined>()
  // Chats the AI is replying in now, so a tab opened mid-reply shows it too: chat → shop and when it started.
  const replying = new Map<string, { shopId: string; at: number }>()
  let client: pg.Client | undefined
  let stopped = false

  function broadcast(event: RealtimeEvent) {
    const data = JSON.stringify(event)
    const shopId = event.type === 'ping' ? undefined : event.shopId
    for (const [ws, socketShop] of sockets) {
      if (shopId && shopId !== socketShop) continue
      try {
        ws.send(data)
      } catch {
        sockets.delete(ws)
      }
    }
  }

  async function connect() {
    if (stopped) return
    const next = new pg.Client({ connectionString })
    next.on('notification', (msg) => {
      if (msg.channel !== REALTIME_CHANNEL || !msg.payload) return
      try {
        // Row triggers send bare rows; the worker sends typed events (live.ts).
        const parsed = JSON.parse(msg.payload)
        const event: RealtimeEvent = parsed.type ? parsed : { type: 'change', ...parsed }
        if (event.type === 'replying') {
          if (event.on) replying.set(event.conversationId, { shopId: event.shopId, at: Date.now() })
          else replying.delete(event.conversationId)
        }
        broadcast(event)
        onChange?.(event)
      } catch (err) {
        log.error('[realtime] bad payload', err)
      }
    })
    next.on('error', (err) => {
      log.error('[realtime] listener error', err.message)
      void next.end().catch(() => {})
      if (client === next) client = undefined
      setTimeout(connect, RECONNECT_DELAY_MS)
    })
    try {
      await next.connect()
      await next.query(`listen ${REALTIME_CHANNEL}`)
      client = next
    } catch (err) {
      log.error('[realtime] connect failed, retrying', (err as Error).message)
      void next.end().catch(() => {})
      setTimeout(connect, RECONNECT_DELAY_MS)
    }
  }

  // Keeps idle connections alive through proxies and lets clients detect dead sockets.
  const ping = setInterval(() => broadcast({ type: 'ping' }), PING_INTERVAL_MS)

  return {
    start: connect,
    add(ws: WSContext, shopId: string | undefined) {
      sockets.set(ws, shopId)
      const now = Date.now()
      for (const [conversationId, r] of replying) {
        if (now - r.at > REPLYING_FOR_MS) replying.delete(conversationId)
        else if (r.shopId === shopId) ws.send(JSON.stringify({ type: 'replying', shopId, conversationId, on: true }))
      }
    },
    remove: (ws: WSContext) => sockets.delete(ws),
    async stop() {
      stopped = true
      clearInterval(ping)
      for (const ws of sockets.keys()) ws.close()
      await client?.end().catch(() => {})
    },
  }
}
