import {
  aiOn,
  and,
  autoAssign,
  conversations,
  type Db,
  eq,
  followUps,
  getAiSettingsCached,
  getWorkspace,
  isNull,
  lt,
  messages,
  or,
} from '@omni/db'
import { QUEUES, type SendMessageJob, shopStatus } from '@omni/shared'
import type { PgBoss } from 'pg-boss'

/** One away message per closed spell: a customer writing five times at night gets it once. */
const AWAY_REPEAT_MS = 8 * 60 * 60 * 1000

/**
 * After a customer message: hand the chat to a teammate when the shop's rule says so, and when the shop
 * is closed and the AI is not answering, tell the customer when someone will be back.
 */
export async function routeInbound(db: Db, boss: PgBoss, conversationId: string, aiEnabled: boolean) {
  // A customer writing first makes any planned nudge pointless.
  await db
    .update(followUps)
    .set({ status: 'canceled', note: 'Customer replied' })
    .where(and(eq(followUps.conversationId, conversationId), eq(followUps.status, 'scheduled')))
  const workspace = await getWorkspace(db)
  const aiReplying = aiEnabled && aiOn(await getAiSettingsCached(db))
  if (workspace.autoAssign === 'all' || (workspace.autoAssign === 'needed' && !aiReplying)) {
    await autoAssign(db, conversationId)
  }
  if (aiReplying || !workspace.awayMessage) return

  const { open, opensAt } = shopStatus(workspace.businessHours, workspace.timezone)
  if (open) return
  const [claimed] = await db
    .update(conversations)
    .set({ awaySentAt: new Date() })
    .where(
      and(
        eq(conversations.id, conversationId),
        or(isNull(conversations.awaySentAt), lt(conversations.awaySentAt, new Date(Date.now() - AWAY_REPEAT_MS))),
      ),
    )
    .returning({ id: conversations.id })
  if (!claimed) return

  // "{opens}" in the message becomes e.g. "tomorrow at 10:00".
  const content = workspace.awayMessage.replaceAll('{opens}', opensAt ?? 'soon')
  const [away] = await db
    .insert(messages)
    .values({ conversationId, direction: 'outbound', senderType: 'user', content, status: 'pending' })
    .returning({ id: messages.id })
  if (!away) return
  await db.update(conversations).set({ lastMessageAt: new Date() }).where(eq(conversations.id, conversationId))
  await boss.send(QUEUES.sendMessage, { messageId: away.id } satisfies SendMessageJob, { retryLimit: 3 })
}
