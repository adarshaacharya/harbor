import { recordAndSettleChat, rememberChat, reviewChat } from '@harbor/ai'
import { aiLimitCached, aiModelReady, askRating, type Db, getAiSettingsCached, inShop } from '@harbor/db'
import { log } from '@harbor/log'
import type { ChatEventJob, ShopEventType } from '@harbor/shared'
import type { PgBoss } from 'pg-boss'

/**
 * The app's own listeners for chat events (shop_events, detected in detectShopEvents; routines listen to the
 * same table). Each event becomes one job; its listeners run in order, in the chat's shop, and a failing
 * listener doesn't stop the others.
 */
type Listener = { name: string; run: (db: Db, conversationId: string, queue: PgBoss) => Promise<unknown> }

/** AI listeners only run when the shop's AI is on, has a model, and is under its spending limit. */
const whenAiReady =
  (run: Listener['run']): Listener['run'] =>
  async (db, conversationId, queue) => {
    const settings = await getAiSettingsCached(db)
    if (!settings.enabled || !aiModelReady(settings) || (await aiLimitCached(db)).paused) return
    await run(db, conversationId, queue)
  }

const memory: Listener = { name: 'memory', run: whenAiReady(rememberChat) }
const quality: Listener = { name: 'quality', run: whenAiReady(reviewChat) }
/** "Was this helpful?" once a chat the AI handled alone goes quiet (no AI call). */
const rating: Listener = { name: 'rating', run: (db, conversationId, queue) => askRating(db, queue, conversationId) }
/** What came of the stretch the AI handled: sold, didn't buy or not shopping (no AI call). */
const result: Listener = { name: 'result', run: (db, conversationId) => recordAndSettleChat(db, conversationId) }

const LISTENERS: Partial<Record<ShopEventType, Listener[]>> = {
  // Memory first: the quality check doesn't need it, but a customer's next message does.
  'chat.idle': [memory, quality, rating, result],
  'chat.busy': [memory],
}

export const hasChatListeners = (type: ShopEventType) => Boolean(LISTENERS[type]?.length)

export async function processChatEvent(db: Db, queue: PgBoss, job: ChatEventJob) {
  for (const listener of LISTENERS[job.type as ShopEventType] ?? []) {
    await inShop(job.shopId, () => listener.run(db, job.conversationId, queue)).catch((err) =>
      log.error(
        `[chat-events] ${listener.name} on ${job.type} ${job.conversationId}:`,
        err instanceof Error ? err.message : err,
      ),
    )
  }
}
