import { INTERRUPTING_ALERTS, type NotificationKind, QUIET_HOURS_ALERTS, quietUntil } from '@omni/shared'
import { eq } from 'drizzle-orm'
import type { Db } from './index.ts'
import { workspaceSettings } from './schema.ts'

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
