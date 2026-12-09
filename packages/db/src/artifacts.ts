import type { ArtifactCard } from '@harbor/shared'
import { inArray } from 'drizzle-orm'
import type { Db } from './index.ts'
import { artifactRuns } from './schema.ts'

type Run = typeof artifactRuns.$inferSelect

/** A run as the chat draws it: one card, filled in step by step. */
export const toArtifactCard = (run: Run): ArtifactCard => ({
  runId: run.id,
  artifact: run.definition.artifact,
  title: run.definition.title,
  orderNumber: run.orderNumber,
  status: run.status,
  steps: run.steps,
  done: run.status === 'done' ? (run.definition.done ?? null) : null,
  continues: run.status === 'done' ? continuesWith(run) : null,
})

/** A finished run that hands back to the AI: what the customer picked, said for them in the chat. */
function continuesWith(run: Run) {
  const step = run.definition.steps.find((s) => 'do' in s && s.do === 'continue_chat' && run.answers[s.id])
  return step ? (run.answers[step.id] ?? null) : null
}

/** The cards of some runs, by run id: for messages that opened them. */
export async function artifactCards(db: Db, runIds: (string | null)[]) {
  const ids = [...new Set(runIds.filter((id): id is string => Boolean(id)))]
  if (!ids.length) return new Map<string, ArtifactCard>()
  const rows = await db.select().from(artifactRuns).where(inArray(artifactRuns.id, ids))
  return new Map(rows.map((r) => [r.id, toArtifactCard(r)]))
}
