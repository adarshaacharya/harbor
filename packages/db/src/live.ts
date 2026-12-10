import { log } from '@harbor/log'
import { REALTIME_CHANNEL, type RealtimeEvent } from '@harbor/shared'
import { sql } from 'drizzle-orm'
import type { Db } from './index.ts'

/**
 * Tells open browsers the AI is working on a chat's reply, then that it stopped, so the inbox shows it live. Goes out
 * on the same NOTIFY channel as row changes (the server's realtime hub). Never fails the reply it describes.
 */
export async function announceReplying(db: Db, shopId: string, conversationId: string, on: boolean) {
  const event: RealtimeEvent = { type: 'replying', shopId, conversationId, on }
  await db
    .execute(sql`select pg_notify(${REALTIME_CHANNEL}, ${JSON.stringify(event)})`)
    .catch((err) => log.warn('[live] replying signal failed', { conversationId, error: err }))
}

/** Runs `work` with the chat marked as "AI replying" for its whole length. */
export async function whileAiReplies<T>(db: Db, shopId: string, conversationId: string, work: () => Promise<T>) {
  await announceReplying(db, shopId, conversationId, true)
  try {
    return await work()
  } finally {
    await announceReplying(db, shopId, conversationId, false)
  }
}
