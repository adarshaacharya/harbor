import {
  describeTrigger,
  parseCsv,
  type ReportItem,
  type ReportRunFile,
  type ReportRunStatus,
  ROUTINE_CHANNEL_WORDS,
  reportFileUrl,
} from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { CalendarClock, CircleAlert, Download, FileSpreadsheet, FileText, ImageIcon, Link2, Play } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { when } from '@/features/routines/routine-page'
import { useAbility } from '@/hooks/use-ability'
import { runSavedReport, savedReportsQuery, shareReportFile } from '@/lib/api'
import { getShopId } from '@/lib/shop'
import { cn } from '@/lib/utils'

/** Run now: queues a run; the list and page read again while it runs. */
export function useRunReport(id: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => runSavedReport(id),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['saved-reports'] }),
    onError: (err) => toast.error(err.message),
  })
}

export function RunNow({ id, running, className }: { id: string; running: boolean; className?: string }) {
  const run = useRunReport(id)
  const busy = running || run.isPending
  return (
    <Button variant="outline" size="sm" className={className} disabled={busy} onClick={() => run.mutate()}>
      {busy ? <Spinner className="size-3.5" /> : <Play className="size-3.5" />}
      {busy ? 'Running' : 'Run now'}
    </Button>
  )
}

export function LastRun({ run }: { run: ReportItem['lastRun'] }) {
  if (!run) return <span>Not run yet</span>
  if (run.status === 'running') return <span>Running…</span>
  return (
    <span className={cn('flex items-center gap-1.5', run.status === 'failed' && 'text-destructive')}>
      {run.status === 'failed' && <CircleAlert className="size-3.5" />}
      {run.status === 'failed' ? 'Failed' : 'Ran'} {when(run.finishedAt ?? run.startedAt).toLowerCase()}
    </span>
  )
}

/** Reports › Your reports: what the owner saved from the Assistant, each a card with its last run and Run now. */
/** "Every Mon at 08:00, to Telegram"; or why it stopped. */
export function ScheduleLine({
  schedule,
  className,
}: {
  schedule: NonNullable<ReportItem['schedule']>
  className?: string
}) {
  const where = schedule.channels.map((c) => ROUTINE_CHANNEL_WORDS[c]).join(' and ')
  return (
    <p className={cn('flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground', className)}>
      <CalendarClock className="size-3.5 shrink-0" />
      <span className="min-w-0 truncate">
        {schedule.enabled
          ? `${describeTrigger(schedule.trigger)}, to ${where}${schedule.sendWhen === 'changed' ? ', when it changes' : ''}`
          : (schedule.pausedReason ?? 'Stopped')}
      </span>
    </p>
  )
}

export function SavedReports() {
  const { data, isPending } = useQuery(savedReportsQuery)
  if (isPending)
    return (
      <div className="grid gap-3 px-4 sm:grid-cols-2 md:px-6 xl:grid-cols-3">
        <Skeleton className="h-28 rounded-[10px]" />
        <Skeleton className="h-28 rounded-[10px]" />
      </div>
    )
  if (!data?.length)
    return (
      <p className="px-4 py-6 text-muted-foreground md:px-6">
        Nothing saved yet. Ask the Assistant for a report, then Save as report.
      </p>
    )
  return (
    <ul aria-label="Your reports" className="grid gap-3 px-4 sm:grid-cols-2 md:px-6 xl:grid-cols-3">
      {data.map((r) => (
        <li key={r.id} className="flex flex-col gap-3 rounded-[10px] border p-3.5">
          <Link
            to="/reports/saved/$reportId"
            params={{ reportId: r.id }}
            className="min-w-0 truncate font-medium text-foreground hover:underline"
          >
            {r.title}
          </Link>
          {r.question && <p className="line-clamp-2 text-muted-foreground">{r.question}</p>}
          {r.schedule && <ScheduleLine schedule={r.schedule} />}
          <div className="mt-auto flex items-center gap-2 border-t pt-2.5 text-xs text-muted-foreground">
            <span className="min-w-0 flex-1 truncate">
              <LastRun run={r.lastRun} />
            </span>
            <RunNow id={r.id} running={r.lastRun?.status === 'running'} className="h-7" />
          </div>
        </li>
      ))}
    </ul>
  )
}

const iconFor = (name: string) =>
  /\.(png|jpe?g)$/i.test(name) ? ImageIcon : /\.(xlsx|csv)$/i.test(name) ? FileSpreadsheet : FileText

const size = (bytes: number) =>
  bytes < 1024
    ? `${bytes} B`
    : bytes < 1024 ** 2
      ? `${Math.round(bytes / 1024)} KB`
      : `${(bytes / 1024 ** 2).toFixed(1)} MB`

/** Where the browser opens a run's file: private files through the signed-in route, in this tab's shop. */
const fileSrc = (path: string) => {
  const url = reportFileUrl(path)
  const shop = getShopId()
  return url.startsWith('/api/') && shop ? `${url}?shop=${encodeURIComponent(shop)}` : url
}

/** Copies a 30-day link to the file, for someone outside the shop. */
function ShareFile({ file }: { file: ReportRunFile }) {
  const share = useMutation({
    mutationFn: () => shareReportFile(file.path.split('/').pop() ?? '', file.name),
    onSuccess: async ({ url }) => {
      await navigator.clipboard.writeText(url).catch(() => undefined)
      toast.success('Link copied. It works for 30 days.')
    },
    onError: (err) => toast.error(err.message),
  })
  if (!file.path.startsWith('/private/')) return null
  return (
    <Button
      variant="ghost"
      size="icon"
      className="size-7"
      aria-label={`Share ${file.name}`}
      disabled={share.isPending}
      onClick={() => share.mutate()}
    >
      <Link2 className="size-3.5" />
    </Button>
  )
}

/** The first rows of a CSV the run made. */
function CsvPreview({ file }: { file: ReportRunFile }) {
  const { data, isError } = useQuery({
    queryKey: ['report-file', file.path],
    queryFn: async () => {
      const res = await fetch(fileSrc(file.path))
      if (!res.ok) throw new Error('File not found')
      return parseCsv(await res.text())
    },
    staleTime: Number.POSITIVE_INFINITY,
  })
  if (isError) return <p className="px-3 py-2 text-xs text-muted-foreground">This file is gone.</p>
  if (!data) return <Skeleton className="h-24 rounded-none" />
  const [head = [], ...rows] = data
  const shown = rows.slice(0, 20)
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs tabular-nums">
        <thead>
          <tr className="border-b text-muted-foreground">
            {head.map((h) => (
              <th key={h} scope="col" className="px-3 py-2 text-start font-medium whitespace-nowrap">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {shown.map((row, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: rows of a file have no id
            <tr key={i} className="border-b last:border-0">
              {row.map((cell, j) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: cells of a row have no id
                <td key={j} className="px-3 py-1.5 whitespace-nowrap">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length > shown.length && (
        <p className="border-t px-3 py-2 text-xs text-muted-foreground">
          {shown.length} of {rows.length} rows
        </p>
      )}
    </div>
  )
}

/** One file a run made: images shown, CSVs previewed, the rest to download. */
export function RunFile({ file }: { file: ReportRunFile }) {
  const Icon = iconFor(file.name)
  const canShare = useAbility().can('update', 'Report')
  return (
    <div className="overflow-hidden rounded-[10px] border">
      <div className="flex items-center gap-2 border-b px-3 py-2">
        <Icon className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate font-medium">{file.name}</span>
        <span className="text-xs text-muted-foreground tabular-nums">{size(file.size)}</span>
        {canShare && <ShareFile file={file} />}
        <Button variant="ghost" size="icon" className="size-7" asChild>
          <a href={fileSrc(file.path)} download={file.name} aria-label={`Download ${file.name}`}>
            <Download className="size-3.5" />
          </a>
        </Button>
      </div>
      {file.type.startsWith('image/') ? (
        <img src={fileSrc(file.path)} alt={file.name} className="w-full" />
      ) : file.type === 'text/csv' ? (
        <CsvPreview file={file} />
      ) : null}
    </div>
  )
}

export const RUN_WORD: Record<ReportRunStatus, string> = { running: 'Running', done: 'Done', failed: 'Failed' }
