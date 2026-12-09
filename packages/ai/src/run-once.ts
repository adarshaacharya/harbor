import { createHash } from 'node:crypto'
import { and, eq, getDb, lt, sql, toolRuns } from '@harbor/db'

type Ctx = { requestContext?: { get(key: string): unknown } }

/** Keys sorted at every level, so the same inputs always hash the same. */
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined)
    return `{${entries
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${JSON.stringify(k)}:${stable(v)}`)
      .join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

/** What a rerun hears about an action the first try started but never finished. */
const UNFINISHED = {
  ok: false,
  error:
    'An earlier try of this reply already started this and didn’t finish, so it isn’t done again. Tell the customer a teammate will check it.',
}

/**
 * Runs a tool's action once per AI run. The run's key (`runKey` on the request context: the customer's message, a
 * follow-up's due time, the team's answer) plus the tool and its exact inputs claim a row first; a rerun with the
 * same key and inputs gets the saved result back and does nothing. Different inputs are a new action. A run without
 * a key (practice chats, Studio) runs as before. The pattern is Stripe's idempotency key and Google ADK's warning
 * that resumed tools may run twice; Mastra has none of its own.
 */
export function runOnce<I, O>(toolId: string, execute: (input: I, context: Ctx) => Promise<O>) {
  return async (input: I, context: Ctx): Promise<O> => {
    const runKey = context.requestContext?.get('runKey')
    if (typeof runKey !== 'string' || context.requestContext?.get('test') === true) return execute(input, context)
    const db = getDb()
    const key = createHash('sha256')
      .update(`${runKey}\n${toolId}\n${stable(input)}`)
      .digest('hex')
    const [claimed] = await db
      .insert(toolRuns)
      .values({ key, toolId })
      .onConflictDoNothing()
      .returning({ id: toolRuns.id })
    if (!claimed) {
      const [done] = await db.select({ result: toolRuns.result }).from(toolRuns).where(eq(toolRuns.key, key))
      return (done?.result ?? UNFINISHED) as O
    }
    let result: O
    try {
      result = await execute(input, context)
    } catch (err) {
      // It threw before doing anything we can rely on: the next try may run it again.
      await db.delete(toolRuns).where(eq(toolRuns.id, claimed.id))
      throw err
    }
    await db
      .update(toolRuns)
      .set({ result: (result ?? null) as unknown })
      .where(eq(toolRuns.id, claimed.id))
    return result
  }
}

/** Forgets actions older than 30 days, in the current shop. Part of the daily upkeep. */
export async function dropOldToolRuns() {
  await getDb()
    .delete(toolRuns)
    .where(and(lt(toolRuns.createdAt, sql`now() - interval '30 days'`)))
}
