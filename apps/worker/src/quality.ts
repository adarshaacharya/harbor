import { reviewChat } from '@omni/ai'
import { aiLimitCached, aiSettings, and, conversations, type Db, desc, eq, gt, inShop, lt, sql } from '@omni/db'

const CHECK_MS = 60_000
/** A chat is checked once it has been quiet this long. */
const QUIET_MS = 30 * 60_000
/** Chats checked per run; the rest wait for the next minute. */
const BATCH = 5
/** Older chats are not gone back over, so a new install doesn't pay to check every chat it ever had. */
const LOOKBACK_MS = 3 * 24 * 60 * 60_000

/**
 * Quiet, recent chats with AI replies since their last check, newest first. Shops with the AI switched off, or
 * without a model set up, are left out.
 */
async function dueChats(db: Db) {
  const now = Date.now()
  return db
    .select({ id: conversations.id, shopId: conversations.shopId })
    .from(conversations)
    .leftJoin(aiSettings, eq(aiSettings.shopId, conversations.shopId))
    .where(
      and(
        eq(aiSettings.enabled, true),
        sql`${aiSettings.model} is not null and (${aiSettings.provider} = 'custom' or ${aiSettings.apiKeyEncrypted} is not null)`,
        gt(conversations.lastMessageAt, new Date(now - LOOKBACK_MS)),
        lt(conversations.lastMessageAt, new Date(now - QUIET_MS)),
        sql`exists (select 1 from messages m where m.conversation_id = ${conversations.id} and m.sender_type = 'ai'
          and m.created_at > coalesce((select max(r.covers_until) from chat_reviews r
            where r.conversation_id = ${conversations.id}), 'epoch'::timestamptz))`,
      ),
    )
    .orderBy(desc(conversations.lastMessageAt))
    .limit(BATCH)
}

/** Checks how recent AI chats went (see reviewChat). */
export async function runQuality(db: Db) {
  for (const chat of await dueChats(db)) {
    await inShop(chat.shopId, async () => {
      if ((await aiLimitCached(db)).paused) return
      // A chat too short to check still gets a row, so it isn't picked again every minute.
      const saved = await reviewChat(db, chat.id)
      if (!saved) await skip(db, chat.id)
    }).catch((err) => console.error('[quality]', chat.id, err instanceof Error ? err.message : err))
  }
}

async function skip(db: Db, conversationId: string) {
  await db.execute(sql`insert into chat_reviews (conversation_id, covers_until)
    select id, last_message_at from conversations where id = ${conversationId}`)
}

export function startQuality(db: Db) {
  let running = false
  const timer = setInterval(async () => {
    if (running) return
    running = true
    await runQuality(db).catch((err) => console.error('[quality] run failed', err))
    running = false
  }, CHECK_MS)
  return () => clearInterval(timer)
}
