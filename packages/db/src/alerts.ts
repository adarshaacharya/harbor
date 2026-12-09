import { INTERRUPTING_ALERTS, type NotificationKind, QUIET_HOURS_ALERTS, quietUntil } from '@harbor/shared'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { members } from './auth-schema.ts'
import type { Db } from './index.ts'
import { notifyUsers } from './notifications.ts'
import { workspaceSettings } from './schema.ts'
import { requireShopId } from './tenant.ts'

/**
 * Whether a new bell item should also interrupt the teammate now (push, Telegram) or wait for the bell and the
 * morning brief: only urgent kinds, and in the shop's quiet hours only the money limit.
 */
export async function interruptsNow(db: Db, shopId: string, kind: NotificationKind, at = new Date()) {
  if (!INTERRUPTING_ALERTS.includes(kind)) return false
  if (QUIET_HOURS_ALERTS.includes(kind)) return true
  const [shop] = await db
    .select({ timezone: workspaceSettings.timezone, quietHours: workspaceSettings.quietHours })
    .from(workspaceSettings)
    .where(eq(workspaceSettings.shopId, shopId))
  return !shop || !quietUntil(shop.timezone, shop.quietHours, at)
}

/** Failed AI replies in this window that mean something's wrong with the AI itself, not one chat. */
const FAILING_WINDOW_MIN = 30
const FAILING_COUNT = 3
/** Once told, the owners hear it again only after this long. */
const FAILING_REPEAT_HOURS = 2

/**
 * After an AI reply failed (its model or key didn't answer and a person took the chat): when that's the 3rd in 30
 * minutes, the owners and admins are told once, at any hour, so the shop doesn't run on people without knowing why.
 * `to` replaces who's told (tests tell only the test owner, so nobody's phone buzzes).
 */
export async function alertIfAiFailing(db: Db, to?: string[]) {
  const { rows } = await db.execute<{ failed: number; told: number }>(sql`
    select
      (select count(*) from ai_activity where kind = 'handed_over' and data->>'handover' = 'ai-error'
        and created_at > now() - make_interval(mins => ${FAILING_WINDOW_MIN}))::int as failed,
      (select count(*) from notifications where kind = 'ai_failing'
        and created_at > now() - make_interval(hours => ${FAILING_REPEAT_HOURS}))::int as told`)
  const counts = rows[0]
  if (!counts || counts.failed < FAILING_COUNT || counts.told > 0) return false
  const bosses =
    to ??
    (
      await db
        .select({ id: members.userId })
        .from(members)
        .where(and(eq(members.organizationId, requireShopId()), inArray(members.role, ['owner', 'admin'])))
    ).map((b) => b.id)
  await notifyUsers(db, bosses, {
    kind: 'ai_failing',
    actorType: 'system',
    body: `${counts.failed} replies failed in the last ${FAILING_WINDOW_MIN} minutes, so people are answering. Check the AI model and its key.`,
  })
  return true
}
