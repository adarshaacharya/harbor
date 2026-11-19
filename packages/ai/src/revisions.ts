import {
  canRunJobs,
  clearAiSettingsCache,
  eq,
  getDb,
  type RestoreResult,
  restoreRevision,
  revisions,
  routines,
} from '@omni/db'
import type { AgentId } from '@omni/shared'
import { dropRoutineSchedule, syncRoutineSchedule } from './routines/run.ts'

/**
 * Brings back a saved version (History's Restore, or the assistant's restore tool) and does what saving it by hand
 * would: a routine is rescheduled, and the AI reads its settings, agents and skills afresh. A routine whose agent is
 * gone isn't brought back, since it couldn't run.
 */
export async function bringBack(revisionId: string): Promise<RestoreResult> {
  const db = getDb()
  const [revision] = await db.select().from(revisions).where(eq(revisions.id, revisionId))
  if (!revision) return { ok: false, error: 'That version is gone' }
  const agentKey = revision.kind === 'routine' ? revision.snapshot.agent_key : undefined
  if (typeof agentKey === 'string' && !(await canRunJobs(db, agentKey as AgentId)))
    return { ok: false, error: 'That version runs on an agent that’s gone. Pick an agent in the routine instead.' }

  const result = await restoreRevision(db, revisionId)
  if (!result.ok) return result
  if (result.kind === 'routine') {
    const [routine] = await db.select().from(routines).where(eq(routines.id, result.itemId))
    if (routine) await syncRoutineSchedule(routine)
    else await dropRoutineSchedule(result.itemId)
  }
  clearAiSettingsCache()
  return result
}
