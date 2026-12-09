import { EMPTY_SHOP_PAGE, type WorkspaceSettings } from '@harbor/shared'
import { and, eq, isNull, or, sql } from 'drizzle-orm'
import { organizations, users } from './auth-schema.ts'
import type { Db } from './index.ts'
import { notifyUsers } from './notifications.ts'
import { agentStatus, conversations, messages, workspaceSettings } from './schema.ts'
import { isShopMember } from './shops.ts'

/** The shop's settings row, created with defaults the first time it is read. */
export async function getWorkspace(db: Db): Promise<WorkspaceSettings> {
  let [row] = await db.select().from(workspaceSettings)
  if (!row) {
    await db.insert(workspaceSettings).values({}).onConflictDoNothing()
    ;[row] = await db.select().from(workspaceSettings)
  }
  if (!row) throw new Error('workspace_settings row missing')
  const [shop] = await db
    .select({ logo: organizations.logo, slug: organizations.slug })
    .from(organizations)
    .where(sql`${organizations.id} = current_setting('app.shop_id', true)`)
  const {
    name,
    brandColor,
    currency,
    country,
    deliveryFee,
    salesTarget,
    timezone,
    businessHours,
    awayMessage,
    autoAssign,
    maxOpenChats,
    sendingCap,
    quietHours,
    onboarding,
    shopPage,
  } = row
  return {
    name,
    logo: shop?.logo ?? null,
    brandColor,
    currency,
    country,
    deliveryFee,
    salesTarget,
    timezone,
    businessHours,
    awayMessage,
    autoAssign,
    maxOpenChats,
    sendingCap,
    quietHours,
    onboarding,
    shopPage: { ...EMPTY_SHOP_PAGE, ...shopPage },
    slug: shop?.slug ?? null,
  }
}

/**
 * Gives an unassigned conversation to the online teammate who has waited longest for a chat (round
 * robin), skipping anyone at their open-chat limit. Returns who got it, or null when nobody is free.
 * A transaction-scoped lock keeps two chats arriving together from going to the same person.
 */
export async function autoAssign(db: Db, conversationId: string, options: { notify?: boolean } = {}) {
  const { maxOpenChats } = await getWorkspace(db)
  const assignee = await db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext('harbor:auto-assign:' || current_setting('app.shop_id', true)))`,
    )
    const [conversation] = await tx
      .select({ assigneeUserId: conversations.assigneeUserId })
      .from(conversations)
      .where(eq(conversations.id, conversationId))
    if (!conversation || conversation.assigneeUserId) return null

    const openChats = sql<number>`(select count(*)::int from conversations c
      where c.assignee_user_id = ${users.id} and c.status <> 'resolved')`
    const [pick] = await tx
      .select({ id: users.id, name: users.name })
      .from(users)
      .leftJoin(agentStatus, eq(agentStatus.userId, users.id))
      .where(
        and(
          or(isNull(users.banned), eq(users.banned, false)),
          isShopMember(),
          // Teammates who never set a status count as online.
          or(isNull(agentStatus.status), eq(agentStatus.status, 'online')),
          maxOpenChats > 0 ? sql`${openChats} < ${maxOpenChats}` : undefined,
        ),
      )
      .orderBy(sql`${agentStatus.lastAssignedAt} asc nulls first`, users.createdAt)
      .limit(1)
    if (!pick) return null

    await tx
      .update(conversations)
      .set({ assigneeUserId: pick.id })
      .where(and(eq(conversations.id, conversationId), isNull(conversations.assigneeUserId)))
    await tx
      .insert(agentStatus)
      .values({ userId: pick.id, lastAssignedAt: new Date() })
      .onConflictDoUpdate({ target: [agentStatus.shopId, agentStatus.userId], set: { lastAssignedAt: new Date() } })
    await tx.insert(messages).values({
      conversationId,
      direction: 'outbound',
      senderType: 'system',
      content: `Assigned to ${pick.name} automatically`,
      status: 'sent',
    })
    return pick
  })
  if (assignee && options.notify !== false) {
    await notifyUsers(db, [assignee.id], { kind: 'assigned', conversationId, actorType: 'system', body: '' })
  }
  return assignee
}
