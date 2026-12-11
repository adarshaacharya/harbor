import type {
  ReportDetail,
  ReportFigures,
  ReportItem,
  ReportRecipe,
  ReportRunFile,
  ReportRunItem,
  ReportRunSource,
} from '@harbor/shared'
import { and, desc, eq, inArray, sql } from 'drizzle-orm'
import type { Db } from './index.ts'
import { reportRuns, reports, routines } from './schema.ts'

/** Saved reports and their runs (the Reports page's "Your reports"). Shop walls come from RLS. */

export async function saveReport(
  db: Db,
  report: { title: string; question: string | null; recipe: ReportRecipe; sourceChatId?: string; userId?: string },
) {
  const [row] = await db
    .insert(reports)
    .values({
      title: report.title,
      question: report.question,
      recipe: report.recipe,
      sourceChatId: report.sourceChatId ?? null,
      createdByUserId: report.userId || null,
    })
    .returning({ id: reports.id })
  if (!row) throw new Error('Report not saved')
  return row.id
}

const iso = (d: Date | null) => (d ? d.toISOString() : null)

type Row = typeof reports.$inferSelect
type Routine = typeof routines.$inferSelect | null

/** A report's schedule from its routine; an event trigger never belongs to a report. */
function scheduleOf(r: Row, routine: Routine): ReportItem['schedule'] {
  if (!routine || routine.trigger.type === 'event') return null
  return {
    routineId: routine.id,
    trigger: routine.trigger,
    channels: routine.channels,
    sendWhen: r.sendWhen,
    summarize: r.summarize,
    enabled: routine.enabled,
    pausedReason: routine.pausedReason,
  }
}

/** Reports with their routine (a schedule), newest first; or the one asked for. */
const withRoutines = (db: Db, id?: string) =>
  db
    .select({ report: reports, routine: routines })
    .from(reports)
    .leftJoin(routines, eq(routines.id, reports.routineId))
    .where(id ? eq(reports.id, id) : undefined)
    .orderBy(desc(reports.createdAt))

function runItem(r: typeof reportRuns.$inferSelect): ReportRunItem {
  return {
    id: r.id,
    source: r.source,
    status: r.status,
    figures: r.figures,
    files: r.files,
    summary: r.summary,
    repaired: r.repaired,
    error: r.error,
    startedAt: r.startedAt.toISOString(),
    finishedAt: iso(r.finishedAt),
  }
}

export async function listReports(db: Db): Promise<ReportItem[]> {
  const joined = await withRoutines(db)
  if (!joined.length) return []
  const rows = joined.map((j) => j.report)
  const routineOf = new Map(joined.map((j) => [j.report.id, j.routine]))
  const latest = await db
    .selectDistinctOn([reportRuns.reportId])
    .from(reportRuns)
    .where(
      inArray(
        reportRuns.reportId,
        rows.map((r) => r.id),
      ),
    )
    .orderBy(reportRuns.reportId, desc(reportRuns.startedAt))
  const last = new Map(latest.map((r) => [r.reportId, r]))
  return rows.map((r) => {
    const run = last.get(r.id)
    return {
      id: r.id,
      title: r.title,
      question: r.question,
      files: r.recipe.outputs.length,
      createdAt: r.createdAt.toISOString(),
      schedule: scheduleOf(r, routineOf.get(r.id) ?? null),
      lastRun: run
        ? { id: run.id, status: run.status, startedAt: run.startedAt.toISOString(), finishedAt: iso(run.finishedAt) }
        : null,
    }
  })
}

export async function getReport(db: Db, id: string): Promise<ReportDetail | null> {
  const [found] = await withRoutines(db, id)
  if (!found) return null
  const r = found.report
  const runs = await db
    .select()
    .from(reportRuns)
    .where(eq(reportRuns.reportId, id))
    .orderBy(desc(reportRuns.startedAt))
    .limit(50)
  const last = runs[0]
  return {
    id: r.id,
    title: r.title,
    question: r.question,
    files: r.recipe.outputs.length,
    createdAt: r.createdAt.toISOString(),
    schedule: scheduleOf(r, found.routine),
    lastRun: last
      ? { id: last.id, status: last.status, startedAt: last.startedAt.toISOString(), finishedAt: iso(last.finishedAt) }
      : null,
    recipe: r.recipe,
    sourceChatId: r.sourceChatId,
    runs: runs.map(runItem),
  }
}

export const reportRecipe = async (db: Db, id: string) =>
  (
    await db
      .select({
        recipe: reports.recipe,
        title: reports.title,
        question: reports.question,
        summarize: reports.summarize,
        routineId: reports.routineId,
      })
      .from(reports)
      .where(eq(reports.id, id))
  )[0] ?? null

/** The report a schedule (routine) runs. */
export const reportOfRoutine = async (db: Db, routineId: string) =>
  (await db.select().from(reports).where(eq(reports.routineId, routineId)))[0] ?? null

/** The last finished run before this one, to tell what changed. */
export async function previousReportRun(db: Db, reportId: string, runId: string) {
  const [row] = await db
    .select()
    .from(reportRuns)
    .where(and(eq(reportRuns.reportId, reportId), eq(reportRuns.status, 'done'), sql`${reportRuns.id} <> ${runId}`))
    .orderBy(desc(reportRuns.startedAt))
    .limit(1)
  return row ?? null
}

export const reportRun = async (db: Db, runId: string) =>
  (await db.select().from(reportRuns).where(eq(reportRuns.id, runId)))[0] ?? null

export async function deleteReport(db: Db, id: string) {
  const gone = await db.delete(reports).where(eq(reports.id, id)).returning({ id: reports.id })
  return gone.length > 0
}

/** A run starting; at most one runs at a time per report, so a double click doesn't run it twice. */
export async function startReportRun(db: Db, reportId: string, source: ReportRunSource) {
  const [busy] = await db
    .select({ id: reportRuns.id })
    .from(reportRuns)
    .where(
      and(
        eq(reportRuns.reportId, reportId),
        eq(reportRuns.status, 'running'),
        // A run stuck longer than this died with its worker.
        sql`${reportRuns.startedAt} > now() - interval '15 minutes'`,
      ),
    )
  if (busy) return { id: busy.id, started: false }
  const [row] = await db.insert(reportRuns).values({ reportId, source }).returning({ id: reportRuns.id })
  if (!row) throw new Error('Run not saved')
  return { id: row.id, started: true }
}

export async function finishReportRun(
  db: Db,
  runId: string,
  result:
    | { files: ReportRunFile[]; figures: ReportFigures; summary?: string | null; repaired?: boolean }
    | { error: string; repaired?: boolean },
) {
  await db
    .update(reportRuns)
    .set(
      'error' in result
        ? { status: 'failed', error: result.error.slice(0, 2000), finishedAt: new Date() }
        : {
            status: 'done',
            files: result.files,
            figures: result.figures,
            summary: result.summary ?? null,
            repaired: result.repaired ?? false,
            finishedAt: new Date(),
          },
    )
    .where(eq(reportRuns.id, runId))
}

/** A fixed recipe, saved for the next runs. */
export async function updateReportRecipe(db: Db, id: string, recipe: ReportRecipe) {
  await db.update(reports).set({ recipe, updatedAt: new Date() }).where(eq(reports.id, id))
}

/** Whether a private file belongs to one of this shop's report runs (RLS keeps it to the shop). */
export async function reportFileOwned(db: Db, path: string) {
  const [row] = await db
    .select({ id: reportRuns.id })
    .from(reportRuns)
    .where(sql`${reportRuns.files} @> ${JSON.stringify([{ path }])}::jsonb`)
    .limit(1)
  return Boolean(row)
}

/** Every file a report's runs made, to delete with it. */
export async function reportFilePaths(db: Db, reportId: string) {
  const rows = await db.select({ files: reportRuns.files }).from(reportRuns).where(eq(reportRuns.reportId, reportId))
  return rows.flatMap((r) => r.files.map((f) => f.path))
}

/** Runs older than `days` that still have files: their files go, their numbers stay. Returns the paths cleared. */
export async function clearOldReportFiles(db: Db, days: number) {
  const old = await db
    .select({ id: reportRuns.id, files: reportRuns.files })
    .from(reportRuns)
    .where(
      and(
        sql`${reportRuns.startedAt} < now() - make_interval(days => ${days})`,
        sql`jsonb_array_length(${reportRuns.files}) > 0`,
      ),
    )
  if (!old.length) return []
  await db
    .update(reportRuns)
    .set({ files: [] })
    .where(
      inArray(
        reportRuns.id,
        old.map((r) => r.id),
      ),
    )
  return old.flatMap((r) => r.files.map((f) => f.path))
}
