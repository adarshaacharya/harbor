import { z } from 'zod'

import type { RoutineChannel, RoutineTrigger } from './index.ts'

/** A schedule time (no events): the same shape as a routine's timed trigger. */
type TimedTrigger = Exclude<RoutineTrigger, { type: 'event' }>

/**
 * A saved report's recipe: what the Assistant actually ran in the chat turn it was saved from, read by the server
 * from that turn's tool calls (never retyped by the model). Re-running it is plain code, with no AI: the same
 * queries on fresh data, the same commands in the sandbox, the same files out.
 */
export type ReportRecipe = {
  /** Read-only SELECTs, each written to data/<file> in the sandbox as CSV before the commands run. */
  queries: { sql: string; file: string }[]
  /** The sandbox commands that worked, in order (writing the script, running it). */
  commands: string[]
  /** The files the turn shared, under out/; a recipe with none keeps each query's CSV instead. */
  outputs: { path: string; kind: ReportFileKind }[]
}

export type ReportFileKind = 'image' | 'pdf' | 'sheet' | 'csv'

/** When a scheduled run is sent (step 2): every time, only when its figures moved. */
export type ReportSendWhen = 'always' | 'changed'

export type ReportRunSource = 'manual' | 'schedule'

/** Run a saved report (its run row is already made, so the page shows it running at once). */
export type ReportRunJob = { shopId: string; reportId: string; runId: string }
export type ReportRunStatus = 'running' | 'done' | 'failed'

/** A file a run made. `path` is "/private/<name>": opened through `reportFileUrl`, never as a public link. */
export type ReportRunFile = { name: string; path: string; type: string; size: number }

/** Where the app opens a run's file: the signed-in route for private files (older runs kept public links). */
export const reportFileUrl = (path: string) =>
  path.startsWith('/private/') ? `/api/reports/saved/files/${path.slice('/private/'.length)}` : path

/** Old runs' files are deleted after this long; their numbers stay. */
export const REPORT_FILES_KEEP_DAYS = 90
/** How long a share link to a report file works. */
export const REPORT_SHARE_DAYS = 30

/** Key numbers of a run: rows per query, and any figures the script printed as one JSON line. */
export type ReportFigures = Record<string, number>

export const REPORT_TITLE_MAX = 120

export const reportTitle = z.string().trim().min(1, 'Give it a name').max(REPORT_TITLE_MAX)

/** The Save button on an answer in the Assistant chat: which chat, and a tool call in the turn being saved. */
export const saveReportBody = z.object({
  chat: z.string().min(1),
  toolCallId: z.string().min(1),
  title: reportTitle,
})

/** One report on the Reports page's list. */
export type ReportItem = {
  id: string
  title: string
  question: string | null
  files: number
  createdAt: string
  /** Its schedule (a routine), when it has one; `enabled` is false once it switched off. */
  schedule: {
    routineId: string
    trigger: TimedTrigger
    channels: RoutineChannel[]
    sendWhen: ReportSendWhen
    summarize: boolean
    enabled: boolean
    pausedReason: string | null
  } | null
  lastRun: { id: string; status: ReportRunStatus; startedAt: string; finishedAt: string | null } | null
}

export type ReportRunItem = {
  id: string
  source: ReportRunSource
  status: ReportRunStatus
  figures: ReportFigures
  files: ReportRunFile[]
  /** A short note on what changed since the last run (when the report asks for one). */
  summary: string | null
  /** The recipe broke and was fixed on this run; it's saved for the next ones. */
  repaired: boolean
  error: string | null
  startedAt: string
  finishedAt: string | null
}

export type ReportDetail = ReportItem & {
  recipe: ReportRecipe
  sourceChatId: string | null
  runs: ReportRunItem[]
}
