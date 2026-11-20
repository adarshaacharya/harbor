import { type AllowRule, MONEY_ALLOW_ACTIONS } from '@omni/shared'
import { and, desc, eq, gt, inArray, or } from 'drizzle-orm'
import type { Db } from './index.ts'
import { allowRules } from './schema.ts'

const toRule = (r: typeof allowRules.$inferSelect): AllowRule => ({
  id: r.id,
  action: r.action,
  scope: r.scope,
  scopeId: r.scopeId,
  until: r.until.toISOString(),
  createdAt: r.createdAt.toISOString(),
})

/** The owner's wider yeses still in force, newest first. */
export async function listAllowRules(db: Db) {
  const rows = await db
    .select()
    .from(allowRules)
    .where(gt(allowRules.until, new Date()))
    .orderBy(desc(allowRules.createdAt))
  return rows.map(toRule)
}

/** Whether a rule lets this action go ahead on its own in any of these places (a chat, an agent). Never for money. */
export async function allowedByRule(
  db: Db,
  action: string,
  places: { scope: 'chat' | 'agent'; scopeId: string }[],
): Promise<boolean> {
  if (MONEY_ALLOW_ACTIONS.includes(action) || places.length === 0) return false
  const [rule] = await db
    .select({ id: allowRules.id })
    .from(allowRules)
    .where(
      and(
        eq(allowRules.action, action),
        gt(allowRules.until, new Date()),
        or(...places.map((p) => and(eq(allowRules.scope, p.scope), eq(allowRules.scopeId, p.scopeId)))),
      ),
    )
    .limit(1)
  return Boolean(rule)
}

/** Saves a wider yes; refuses money. Returns the rule so the card can offer Undo. */
export async function addAllowRule(
  db: Db,
  input: { action: string; scope: 'chat' | 'agent'; scopeId: string; until: Date; userId: string },
) {
  if (MONEY_ALLOW_ACTIONS.includes(input.action)) throw new Error('Money always asks')
  const [row] = await db
    .insert(allowRules)
    .values({
      action: input.action,
      scope: input.scope,
      scopeId: input.scopeId,
      until: input.until,
      createdByUserId: input.userId,
    })
    .returning()
  if (!row) throw new Error('Could not save the rule')
  return toRule(row)
}

export async function removeAllowRules(db: Db, ids: string[]) {
  if (ids.length) await db.delete(allowRules).where(inArray(allowRules.id, ids))
}
