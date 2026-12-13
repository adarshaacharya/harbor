import { explainLostChats, settleAndMarkResults } from '@harbor/ai'
import { type Db, inShop, organizations } from '@harbor/db'
import { log } from '@harbor/log'

/**
 * In each shop: chat results worked out again from orders and returns, open ones settled once their window passes
 * (each change marked on the AI's trace), then a few lost ones given a reason (an AI call, so only when the shop's AI
 * is ready).
 */
export async function settleAllChatResults(db: Db) {
  for (const shop of await db.select({ id: organizations.id }).from(organizations)) {
    await inShop(shop.id, async () => {
      await settleAndMarkResults(db)
      await explainLostChats(db)
    }).catch((err) => log.error('[chat-results] settle failed', { shopId: shop.id, error: err }))
  }
}
