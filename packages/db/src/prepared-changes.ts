import { and, eq, isNull } from 'drizzle-orm'
import type { Db } from './index.ts'
import { preparedChanges } from './schema.ts'

export type PreparedStep = { tool: string; input: Record<string, unknown> }

/** Keeps changes a background specialist prepared; returns their id. */
export async function savePreparedChanges(
  db: Db,
  input: { userId: string | null; agentKey: string; steps: PreparedStep[] },
) {
  const [row] = await db.insert(preparedChanges).values(input).returning({ id: preparedChanges.id })
  return (row as { id: string }).id
}

/** Prepared changes not yet applied, or undefined. */
export async function openPreparedChanges(db: Db, id: string) {
  const [row] = await db
    .select()
    .from(preparedChanges)
    .where(and(eq(preparedChanges.id, id), isNull(preparedChanges.usedAt)))
  return row
}

/** Marks them applied; false when they already were (so they never run twice). */
export async function usePreparedChanges(db: Db, id: string) {
  const rows = await db
    .update(preparedChanges)
    .set({ usedAt: new Date() })
    .where(and(eq(preparedChanges.id, id), isNull(preparedChanges.usedAt)))
    .returning({ id: preparedChanges.id })
  return rows.length > 0
}
