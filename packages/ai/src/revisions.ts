import {
  and,
  canRunJobs,
  clearAiSettingsCache,
  desc,
  eq,
  getDb,
  lt,
  type RestoreResult,
  removeRevisionItem,
  restoreRevision,
  revisions,
  routines,
  UNDO_CREATE,
} from '@harbor/db'
import type { AgentId } from '@harbor/shared'

/**
 * Brings back a saved version (History's Restore, or the assistant's restore tool) and does what saving it by hand
 * would: a routine is rescheduled, and the AI reads its settings, agents and skills afresh. A routine whose agent is
 * gone isn't brought back, since it couldn't run.
 */
export async function bringBack(revisionId: string, only?: string[]): Promise<RestoreResult> {
  const db = getDb()
  const [revision] = await db.select().from(revisions).where(eq(revisions.id, revisionId))
  if (!revision) return { ok: false, error: 'That version is gone' }
  const agentKey = revision.kind === 'routine' ? revision.snapshot.agent_key : undefined
  if (typeof agentKey === 'string' && !(await canRunJobs(db, agentKey as AgentId)))
    return { ok: false, error: 'That version runs on an agent that’s gone. Pick an agent in the routine instead.' }

  const result = await restoreRevision(db, revisionId, only)
  if (!result.ok) return result
  await afterChange(result.kind, result.itemId)
  return result
}

/** What a saved change needs afterwards: a routine rescheduled (or dropped), the AI's settings read afresh. */
async function afterChange(kind: string, itemId: string) {
  if (kind === 'routine') {
    // Loaded here: the routine runner imports the assistant's tools, which import this file.
    const { dropRoutineSchedule, syncRoutineSchedule } = await import('./routines/run.ts')
    const [routine] = await getDb().select().from(routines).where(eq(routines.id, itemId))
    if (routine) await syncRoutineSchedule(routine)
    else await dropRoutineSchedule(itemId)
  }
  clearAiSettingsCache()
}

/**
 * Takes back one change from the Changes page, and only it: the settings it changed go back to the version before
 * (anything else stays), a deleted item comes back, and an item it made is deleted again (kept in its history). Only
 * the item's latest change can be undone this way; an older one is brought back from the item's History.
 */
export async function undoChange(revisionId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const db = getDb()
  const [revision] = await db.select().from(revisions).where(eq(revisions.id, revisionId))
  if (!revision) return { ok: false, error: 'That change is gone' }
  const [latest] = await db
    .select({ id: revisions.id })
    .from(revisions)
    .where(and(eq(revisions.kind, revision.kind), eq(revisions.itemId, revision.itemId)))
    .orderBy(desc(revisions.version))
    .limit(1)
  if (latest?.id !== revision.id)
    return { ok: false, error: 'It changed again since. Open it to bring back the version you want.' }

  if (revision.source === 'delete') return bringBack(revision.id)
  if (revision.source === 'create') {
    if (!UNDO_CREATE.includes(revision.kind)) return { ok: false, error: 'This can’t be undone from here' }
    await removeRevisionItem(db, revision.kind, revision.itemId)
    await afterChange(revision.kind, revision.itemId)
    return { ok: true }
  }
  // The closest earlier one: versions a test or check made and undid are forgotten, leaving gaps in the numbers.
  const [before] = await db
    .select({ id: revisions.id })
    .from(revisions)
    .where(
      and(
        eq(revisions.kind, revision.kind),
        eq(revisions.itemId, revision.itemId),
        lt(revisions.version, revision.version),
      ),
    )
    .orderBy(desc(revisions.version))
    .limit(1)
  if (!before) return { ok: false, error: 'There’s no earlier version to go back to' }
  return bringBack(before.id, revision.changedKeys)
}
