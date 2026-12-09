import {
  type AllowChoice,
  type AllowOptions,
  type AllowRule,
  allowUntil,
  alwaysAllowKeyOf,
  MONEY_ALLOW_ACTIONS,
} from '@harbor/shared'
import { and, desc, eq, gt, inArray, or } from 'drizzle-orm'
import type { Db } from './index.ts'
import { allowRules, type approvals } from './schema.ts'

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

type Ask = Pick<typeof approvals.$inferSelect, 'kind' | 'source' | 'risk' | 'payload' | 'requestedByUserId'>

/**
 * The rule a wider yes on this ask would save: what it allows, and where (the asking teammate's assistant chat, the
 * agent that asked). A customer-chat ask allows its kind for the Sales agent; an owner card, its tool for the agent
 * that called it. Money, high risk, questions and plans never get one.
 */
function allowTargetOf(ask: Ask): { action: string; chat: string | null; agent: string } | null {
  if (ask.risk === 'high') return null
  if (ask.source === 'chat') {
    const key = alwaysAllowKeyOf(ask.kind)
    return key ? { action: key, chat: null, agent: 'sales' } : null
  }
  const { toolName, agentKey, chat, plan } = ask.payload as {
    toolName?: string
    agentKey?: string
    chat?: string
    plan?: boolean
  }
  if (ask.kind !== 'change' || plan || !toolName || MONEY_ALLOW_ACTIONS.includes(toolName)) return null
  return {
    action: toolName,
    chat: chat && ask.requestedByUserId ? `${ask.requestedByUserId}:${chat}` : null,
    agent: agentKey ?? 'assistant',
  }
}

/** What a card's Approve menu may offer for this ask. */
export function allowOptionsOf(ask: Ask): AllowOptions {
  const target = allowTargetOf(ask)
  return target && { chat: target.chat !== null, agent: target.agent }
}

/** Saves the wider yes the teammate picked on this ask's card; refuses one the ask can't carry. */
export async function allowFromAsk(db: Db, ask: Ask, choice: AllowChoice, userId: string) {
  const target = allowTargetOf(ask)
  const scopeId = choice.scope === 'chat' ? target?.chat : target?.agent
  if (!target || !scopeId) throw new Error('This one always asks you')
  return addAllowRule(db, { action: target.action, scope: choice.scope, scopeId, until: allowUntil(choice), userId })
}
