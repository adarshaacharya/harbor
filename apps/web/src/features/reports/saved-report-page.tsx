import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { CalendarClock, CircleAlert, CircleCheck, MessageSquare, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { PageHeader } from '@/components/layout/page-header'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { openAssistant } from '@/features/assistant/open'
import { when } from '@/features/routines/routine-page'
import { useAbility } from '@/hooks/use-ability'
import { deleteSavedReport, savedReportQuery } from '@/lib/api'
import { cn } from '@/lib/utils'
import { ReportScheduleDialog } from './report-schedule'
import { RUN_WORD, RunFile, RunNow, ScheduleLine } from './saved'

const back = { to: '/reports', search: { view: 'saved' }, label: 'Your reports' } as const

/** One saved report: its latest run's files (images shown, tables previewed), Run now, past runs, Delete. */
export function SavedReportPage({ reportId }: { reportId: string }) {
  const router = useRouter()
  const queryClient = useQueryClient()
  const ability = useAbility()
  const canDelete = ability.can('delete', 'Report')
  const canSchedule = ability.can('update', 'Report')
  const [scheduling, setScheduling] = useState(false)
  const { data, isPending, isError } = useQuery(savedReportQuery(reportId))
  const [picked, setPicked] = useState<string>()
  const [confirm, setConfirm] = useState(false)
  const remove = useMutation({
    mutationFn: () => deleteSavedReport(reportId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['saved-reports'] })
      void router.navigate({ to: '/reports', search: { view: 'saved' } })
    },
    onError: (err) => toast.error(err.message),
  })

  if (isPending)
    return (
      <div className="flex flex-col gap-4 px-4 py-4 md:px-6">
        <Skeleton className="h-8 w-60" />
        <Skeleton className="h-60 rounded-[10px]" />
      </div>
    )
  if (isError || !data)
    return (
      <>
        <PageHeader title="Report" back={back} />
        <p className="px-4 py-6 text-[13px] text-muted-foreground md:px-6">This report is gone.</p>
      </>
    )

  const running = data.lastRun?.status === 'running'
  const finished = data.runs.filter((r) => r.status !== 'running')
  const shown = data.runs.find((r) => r.id === picked) ?? finished[0]

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto pb-8 text-[13px]">
      <PageHeader
        title={data.title}
        back={back}
        actions={
          <>
            {data.sourceChatId && (
              <Button variant="ghost" size="sm" onClick={() => router.history.push(`/assistant/${data.sourceChatId}`)}>
                <MessageSquare className="size-3.5" />
                <span className="max-sm:sr-only">Chat</span>
              </Button>
            )}
            {canSchedule && (
              <Button variant="ghost" size="sm" onClick={() => setScheduling(true)}>
                <CalendarClock className="size-3.5" />
                <span className="max-sm:sr-only">{data.schedule ? 'Schedule' : 'Send by itself'}</span>
              </Button>
            )}
            {canDelete && (
              <Button variant="ghost" size="sm" aria-label="Delete report" onClick={() => setConfirm(true)}>
                <Trash2 className="size-3.5" />
              </Button>
            )}
            <RunNow id={data.id} running={running} />
          </>
        }
      />

      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 pt-5 md:px-6">
        {(data.question || data.schedule) && (
          <div className="flex flex-col gap-1">
            {data.question && <p className="text-muted-foreground">“{data.question}”</p>}
            {data.schedule && <ScheduleLine schedule={data.schedule} />}
          </div>
        )}

        <section aria-label="Latest run" className="flex flex-col gap-3">
          {!shown ? (
            <p className="text-muted-foreground">
              {running ? 'Running…' : 'Not run yet here. Run now to make it on today’s data.'}
            </p>
          ) : shown.status === 'failed' ? (
            <p className="flex items-start gap-2 rounded-[10px] border border-destructive/30 bg-destructive/5 px-3.5 py-3 text-destructive">
              <CircleAlert className="mt-0.5 size-3.5 shrink-0" />
              <span className="min-w-0 break-words">{shown.error ?? 'It failed'}</span>
            </p>
          ) : (
            <>
              {(shown.summary || shown.repaired) && (
                <div className="flex flex-col gap-1 rounded-[10px] bg-muted/50 px-3.5 py-3">
                  {shown.summary && <p className="whitespace-pre-line">{shown.summary}</p>}
                  {shown.repaired && (
                    <p className="text-xs text-muted-foreground">Its steps broke and were fixed to match your data.</p>
                  )}
                </div>
              )}
              {shown.files.length ? (
                <div className="grid gap-3">
                  {shown.files.map((f) => (
                    <RunFile key={f.path} file={f} />
                  ))}
                </div>
              ) : (
                <p className="text-muted-foreground">
                  This run’s files were removed after 90 days. Its numbers are kept.
                </p>
              )}
              <Button
                variant="ghost"
                size="sm"
                className="self-start"
                onClick={() =>
                  openAssistant(`About my saved report “${data.title}” (report ${data.id}, run ${shown.id}): `)
                }
              >
                <MessageSquare className="size-3.5" />
                Ask about this
              </Button>
            </>
          )}
        </section>

        {data.runs.length > 0 && (
          <section aria-label="Runs" className="flex flex-col gap-2">
            <h2 className="text-xs font-medium text-muted-foreground">Runs</h2>
            <ul className="divide-y overflow-hidden rounded-[10px] border">
              {data.runs.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    disabled={r.status === 'running'}
                    onClick={() => setPicked(r.id)}
                    className={cn(
                      'flex w-full items-center gap-3 px-3.5 py-2.5 text-start transition-colors hover:bg-accent/60',
                      r.id === shown?.id && 'bg-accent/40',
                    )}
                  >
                    {r.status === 'running' ? (
                      <Spinner className="size-3.5" />
                    ) : r.status === 'failed' ? (
                      <CircleAlert className="size-3.5 text-destructive" />
                    ) : (
                      <CircleCheck className="size-3.5 text-success-foreground" />
                    )}
                    <span className="min-w-0 flex-1 truncate">{when(r.startedAt)}</span>
                    <span className="text-xs text-muted-foreground">
                      {r.status === 'done'
                        ? `${r.files.length} ${r.files.length === 1 ? 'file' : 'files'}`
                        : RUN_WORD[r.status]}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      <ReportScheduleDialog report={data} open={scheduling} onOpenChange={setScheduling} />

      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete “{data.title}”?</AlertDialogTitle>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => remove.mutate()}
              className="bg-destructive text-white hover:bg-destructive/90"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
