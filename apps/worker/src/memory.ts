import { rememberChat } from '@omni/ai'
import { aiLimitCached, aiSettings, and, conversations, type Db, desc, eq, gt, inShop, lt, or, sql } from '@omni/db'

const CHECK_MS = 60_000
/** A chat is remembered once it has been quiet this long… */
const QUIET_MS = 30 * 60_000
/** …or, while it keeps going, at least this often… */
const ACTIVE_MS = 2 * 60 * 60_000
/** …or as soon as this many messages have come in since the last summary, so a busy chat never outruns it. */
const NEW_MESSAGES = 20
/** Chats remembered per run; the rest wait for the next minute. */
const BATCH = 10
/** Older chats are not gone back over, so turning this on does not cost a call for every chat ever had. */
const LOOKBACK_MS = 30 * 24 * 60 * 60_000

/**
 * Recent chats with messages the AI has not remembered yet that are quiet, or busy for hours, newest first.
 * Shops with the AI switched off, or without a model set up, are left out.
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
        sql`${conversations.lastMessageAt} > coalesce(${conversations.summarizedAt}, 'epoch'::timestamptz)`,
        or(
          lt(conversations.lastMessageAt, new Date(now - QUIET_MS)),
          sql`coalesce(${conversations.summarizedAt}, ${conversations.createdAt}) < ${new Date(now - ACTIVE_MS)}`,
          sql`(select count(*) from messages m where m.conversation_id = ${conversations.id}
            and m.sender_type <> 'system' and not m.is_private
            and m.created_at > coalesce(${conversations.summarizedAt}, 'epoch'::timestamptz)) >= ${NEW_MESSAGES}`,
        ),
      ),
    )
    .orderBy(desc(conversations.lastMessageAt))
    .limit(BATCH)
}

/** Keeps the AI's memory of chats and customers up to date (see rememberChat). */
export async function runMemory(db: Db) {
  for (const chat of await dueChats(db)) {
    await inShop(chat.shopId, async () => {
      if ((await aiLimitCached(db)).paused) return
      await rememberChat(db, chat.id)
    }).catch((err) => console.error('[memory]', chat.id, err instanceof Error ? err.message : err))
  }
}

export function startMemory(db: Db) {
  let running = false
  const timer = setInterval(async () => {
    if (running) return
    running = true
    await runMemory(db).catch((err) => console.error('[memory] run failed', err))
    running = false
  }, CHECK_MS)
  return () => clearInterval(timer)
}
