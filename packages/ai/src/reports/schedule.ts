import { eq, getDb, previousReportRun, reportOfRoutine, reportRun, reports, routines } from '@harbor/db'
import { describeTrigger, type ReportFigures, type ReportSchedule, ROUTINE_CHANNEL_WORDS } from '@harbor/shared'
import { runReport } from './run.ts'

type Routine = typeof routines.$inferSelect

/** Lazy: routines/run.ts loads the agents, whose tools import this file. */
const routineSchedules = () => import('../routines/run.ts')

/**
 * A saved report's schedule is an ordinary routine the app runs in code (`builtIn: 'report'`, linked from
 * `reports.routine_id`): it reuses routines' times, Mastra schedules, missed-run alerts, failure pauses and delivery.
 */

/** "Every Monday at 08:00, to Telegram and email, only when its numbers change." */
export function describeSchedule(schedule: ReportSchedule) {
  const where = schedule.channels.map((c) => ROUTINE_CHANNEL_WORDS[c]).join(' and ')
  return `${describeTrigger(schedule.trigger)}, to ${where}${schedule.sendWhen === 'changed' ? ', only when its numbers change' : ''}${schedule.summarize ? ', with a note on what changed' : ''}`
}

/** Sets, changes or (with null) removes a report's schedule. Inside the report's shop. */
export async function setReportSchedule(reportId: string, schedule: ReportSchedule | null, userId?: string) {
  const db = getDb()
  const [report] = await db.select().from(reports).where(eq(reports.id, reportId))
  if (!report) return false
  if (!schedule) {
    if (report.routineId) await removeRoutine(report.routineId)
    await db.update(reports).set({ routineId: null }).where(eq(reports.id, reportId))
    return true
  }
  const values = {
    name: report.title.slice(0, 80),
    instructions: `Runs the saved report “${report.title}” on fresh data, with no AI.`,
    trigger: schedule.trigger,
    extraTriggers: [],
    builtIn: 'report' as const,
    toolsets: [],
    notify: 'always' as const,
    channels: schedule.channels,
    enabled: true,
    pausedReason: null,
    failures: 0,
  }
  const [routine] = report.routineId
    ? await db.update(routines).set(values).where(eq(routines.id, report.routineId)).returning()
    : await db
        .insert(routines)
        .values({ ...values, createdByUserId: userId || null })
        .returning()
  if (!routine) throw new Error('Schedule not saved')
  await (await routineSchedules()).syncRoutineSchedule(routine)
  await db
    .update(reports)
    .set({ routineId: routine.id, sendWhen: schedule.sendWhen, summarize: schedule.summarize ?? false })
    .where(eq(reports.id, reportId))
  return true
}

/** Removes a report's routine and its Mastra schedule (the report is being deleted or unscheduled). */
export async function removeRoutine(routineId: string) {
  await getDb().delete(routines).where(eq(routines.id, routineId))
  await (await routineSchedules()).dropRoutineSchedule(routineId)
}

const signed = (n: number) => (n > 0 ? `+${n}` : String(n))

/** Each figure, with how it moved since the last run: "orders.csv: 4 rows", "revenue: 1250 (+30)". */
function figureLines(now: ReportFigures, before: ReportFigures | null) {
  return Object.entries(now).map(([name, value]) => {
    const was = before?.[name]
    const moved = was === undefined || was === value ? '' : ` (${signed(value - was)})`
    // A query's file counts rows; a number the script printed is shown as it is.
    return `${name}: ${value}${name.endsWith('.csv') ? (value === 1 ? ' row' : ' rows') : ''}${moved}`
  })
}

const sameFigures = (a: ReportFigures, b: ReportFigures) =>
  Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([k, v]) => b[k] === v)

export type ScheduledReport =
  | { ok: true; reportId: string; report: string; changed: boolean; files: { url: string; name: string }[] }
  | { ok: false; reportId: string | null; error: string }
  | { ok: 'busy'; reportId: string }

/**
 * One scheduled run of a report: its recipe re-run (no AI), then what to tell, with each figure's move since the
 * last run. `changed` is false when every figure is as it was, for "only when its numbers change".
 */
export async function runScheduledReport(routine: Routine): Promise<ScheduledReport> {
  const db = getDb()
  const report = await reportOfRoutine(db, routine.id)
  if (!report) return { ok: false, reportId: null, error: 'Its report was deleted' }
  const result = await runReport(report.id, 'schedule')
  if (!result) return { ok: false, reportId: report.id, error: 'Its report was deleted' }
  if (!result.ok && 'busy' in result) return { ok: 'busy', reportId: report.id }
  if (!result.ok) return { ok: false, reportId: report.id, error: result.error }
  const run = await reportRun(db, result.runId)
  const before = await previousReportRun(db, report.id, result.runId)
  const figures = run?.figures ?? {}
  const files = (run?.files ?? []).map((f) => ({ url: f.path, name: f.name }))
  const lines = [
    `**${report.title}**`,
    ...(run?.summary ? [run.summary] : []),
    ...(run?.repaired ? ['Its steps broke and were fixed to match your data.'] : []),
    ...figureLines(figures, before?.figures ?? null),
    `[Open the report](/reports/saved/${report.id})`,
  ]
  return {
    ok: true,
    reportId: report.id,
    report: lines.join('\n'),
    changed: !before || !sameFigures(figures, before.figures),
    files,
  }
}
