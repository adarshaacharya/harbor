import {
  AnalystQueryError,
  aiLimitCached,
  finishReportRun,
  getDb,
  previousReportRun,
  reportRecipe,
  requireShopId,
  runAnalystQuery,
  startReportRun,
  updateReportRecipe,
} from '@harbor/db'
import {
  QUEUES,
  type ReportFigures,
  type ReportRecipe,
  type ReportRunFile,
  type ReportRunJob,
  type ReportRunSource,
} from '@harbor/shared'
import { deleteUpload, readUpload, savePrivateFile } from '@harbor/storage'
import { jobQueue } from '../job-queue.ts'
import { reportSandbox, sandboxFileType, toCsv } from '../sandbox.ts'
import { repairRecipe } from './repair.ts'
import { summarizeChange } from './summary.ts'

const MAX_ROWS = 50_000

/** The script may print its key numbers as one JSON line (`{"total": 1200}`); those become the run's figures. */
function printedFigures(stdout: string): ReportFigures {
  const line = stdout.trim().split('\n').at(-1)?.trim() ?? ''
  if (!line.startsWith('{')) return {}
  try {
    const parsed = JSON.parse(line) as Record<string, unknown>
    return Object.fromEntries(
      Object.entries(parsed).filter((e): e is [string, number] => typeof e[1] === 'number' && Number.isFinite(e[1])),
    )
  } catch {
    return {}
  }
}

const tail = (text: string) => text.trim().split('\n').slice(-6).join('\n')

class RunFailed extends Error {}

type Made = { files: ReportRunFile[]; figures: ReportFigures; tables: Record<string, string> }

/**
 * One go at a recipe, with no AI: each query on fresh data (read-only, this shop only), its CSVs into the report's
 * own sandbox session, the same commands, then the files it made are stored privately. Throws RunFailed with why.
 */
async function make(reportId: string, recipe: ReportRecipe): Promise<Made> {
  const db = getDb()
  const sandbox = recipe.commands.length ? reportSandbox(reportId) : null
  try {
    const figures: ReportFigures = {}
    const csv = new Map<string, string>()
    for (const q of recipe.queries) {
      const { rows } = await runAnalystQuery(db, q.sql, MAX_ROWS).catch((err: unknown) => {
        throw new RunFailed(err instanceof AnalystQueryError ? `A query failed: ${err.message}` : String(err))
      })
      csv.set(`data/${q.file}`, toCsv(rows))
      figures[q.file] = rows.length
    }

    const read = async (path: string) => {
      const kept = csv.get(path)
      if (kept !== undefined) return new TextEncoder().encode(kept)
      if (!sandbox) throw new RunFailed(`It didn’t make ${path.split('/').pop()}`)
      return new Uint8Array(
        await sandbox.readFile(path).catch(() => {
          throw new RunFailed(`It didn’t make ${path.split('/').pop()}`)
        }),
      )
    }

    if (sandbox) {
      // A clean folder each run, so a file the last run made can't pass for this one's.
      await sandbox.executeCommand('rm -rf out data && mkdir -p out data')
      await sandbox.writeFiles([...csv].map(([path, content]) => ({ path, content })))
      for (const command of recipe.commands) {
        const result = await sandbox.executeCommand(command)
        if (!result.success)
          throw new RunFailed(`A step failed (exit ${result.exitCode}): ${tail(result.stderr || result.stdout)}`)
        Object.assign(figures, printedFigures(result.stdout))
      }
    }

    const files: ReportRunFile[] = []
    const tables: Record<string, string> = {}
    for (const output of recipe.outputs) {
      const bytes = await read(output.path)
      const type = sandboxFileType(output.path)
      const name = output.path.split('/').pop() ?? output.path
      if (type === 'text/csv') tables[name] = new TextDecoder().decode(bytes.slice(0, 4000))
      files.push({ name, path: await savePrivateFile(bytes, type), type, size: bytes.byteLength })
    }
    return { files, figures, tables }
  } finally {
    await sandbox?.destroy()
  }
}

/** The CSVs a run made, read back (first part only), for comparing with the next run. */
async function tablesOf(files: ReportRunFile[]) {
  const tables: Record<string, string> = {}
  for (const f of files.filter((f) => f.type === 'text/csv')) {
    const read = await readUpload(f.path).catch(() => null)
    if (read) tables[f.name] = new TextDecoder().decode(read.bytes.slice(0, 4000))
  }
  return tables
}

/** Files a failed try stored before it broke never belong to a run: removed. */
const drop = (files: ReportRunFile[]) => Promise.all(files.map((f) => deleteUpload(f.path).catch(() => undefined)))

/**
 * Re-runs a saved report. Its recipe runs as plain code; if it breaks, the AI gets one try at fixing it (when the
 * shop is within its AI limit), and a fix that makes the same files is saved for next time. With `summarize` on, a
 * short note says what changed since the last run. A failure is saved as a failed run with why. Inside the shop.
 */
export async function runReport(reportId: string, source: ReportRunSource, runId?: string) {
  const db = getDb()
  const saved = await reportRecipe(db, reportId)
  if (!saved) return null
  const run = runId ? { id: runId, started: true } : await startReportRun(db, reportId, source)
  // One already going (Run now, a moment ago) is left to finish.
  if (!run.started) return { runId: run.id, ok: false as const, busy: true, error: 'It was already running' }
  let made: Made
  let repaired = false
  try {
    made = await make(reportId, saved.recipe)
  } catch (err) {
    const error = err instanceof RunFailed ? err.message : err instanceof Error ? err.message : 'The run failed'
    const fixed = (await aiLimitCached(db)).paused ? null : await repairRecipe({ ...saved, id: reportId, error })
    const retried = fixed ? await make(reportId, fixed).catch(() => null) : null
    if (!fixed || !retried) {
      await finishReportRun(db, run.id, { error })
      return { runId: run.id, ok: false as const, error }
    }
    await updateReportRecipe(db, reportId, fixed)
    made = retried
    repaired = true
  }
  const before = await previousReportRun(db, reportId, run.id)
  const summary =
    saved.summarize && before && !(await aiLimitCached(db)).paused
      ? await summarizeChange({
          title: saved.title,
          now: made.figures,
          before: before.figures,
          tables: { now: made.tables, before: await tablesOf(before.files) },
        })
      : null
  await finishReportRun(db, run.id, { files: made.files, figures: made.figures, summary, repaired }).catch(
    async (err) => {
      await drop(made.files)
      throw err
    },
  )
  return { runId: run.id, ok: true as const }
}

/** Starts a run in the worker (Run now, or right after saving); a run already going is left to finish. */
export async function queueReportRun(reportId: string) {
  const run = await startReportRun(getDb(), reportId, 'manual')
  if (run.started)
    await jobQueue().send(
      QUEUES.reportRun,
      { shopId: requireShopId(), reportId, runId: run.id } satisfies ReportRunJob,
      { retryLimit: 0 },
    )
  return run.id
}
