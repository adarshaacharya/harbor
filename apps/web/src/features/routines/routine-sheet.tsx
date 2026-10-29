import { describeTrigger, formatUsd, type RoutineItem, type RoutineRunItem, type RoutineRunStatus } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { format } from 'date-fns'
import { ClipboardCheck, Pencil, Play, Trash2, TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Rich } from '@/components/rich-text'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { Trace, TraceIcon, TraceLine, TraceTitle } from '@/components/ui/trace'
import { FollowUps } from '@/features/goals'
import { ExplainSheet } from '@/features/inbox/explain-sheet'
import { useAbility } from '@/hooks/use-ability'
import { deleteRoutine, routineRunsQuery, runRoutineNow } from '@/lib/api'
import { describeFollowUp } from './describe'

export const RUN_STATUS: Record<RoutineRunStatus, { label: string; tone: 'ai' | 'success' | 'danger' | 'muted' }> = {
  running: { label: 'Running', tone: 'ai' },
  done: { label: 'Reported', tone: 'success' },
  quiet: { label: 'All calm', tone: 'muted' },
  failed: { label: 'Failed', tone: 'danger' },
  skipped: { label: 'Skipped', tone: 'muted' },
}

const SOURCE = { schedule: 'On schedule', event: 'On an event', manual: 'Run by hand' } as const

const ACTION_LABEL: Record<string, string> = {
  reminded: 'Reminded',
  assigned: 'Assigned',
  goal: 'Started a goal',
  suggested: 'Suggested',
}

/**
 * One routine: what it is set to do, and what each run found and did. A routine that messages customers shows who
 * it is working on now and who it finished instead.
 */
export function RoutineSheet({
  routine,
  onClose,
  onEdit,
  onOpenGoal,
}: {
  routine: RoutineItem | null
  onClose: () => void
  onEdit: (routine: RoutineItem) => void
  onOpenGoal: (goalId: string) => void
}) {
  const queryClient = useQueryClient()
  const canEdit = useAbility().can('update', 'Workspace')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [why, setWhy] = useState<string | null>(null)
  const { data: runs, isPending } = useQuery({
    ...routineRunsQuery(routine?.id ?? ''),
    enabled: Boolean(routine && !routine.followUp),
  })
  const run = useMutation({
    mutationFn: runRoutineNow,
    onSuccess: (result) => {
      if (result.status === 'failed') toast.error(result.error ?? 'The run failed')
      else toast.success(result.status === 'quiet' ? 'Done: all calm' : 'Done')
      void queryClient.invalidateQueries({ queryKey: ['routines'] })
    },
    onError: (err) => toast.error(err.message),
  })
  const remove = useMutation({
    mutationFn: deleteRoutine,
    onSuccess: () => {
      toast.success('Routine deleted')
      void queryClient.invalidateQueries({ queryKey: ['routines'] })
      onClose()
    },
    onError: (err) => toast.error(err.message),
  })

  return (
    <Sheet open={routine !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="flex w-full flex-col gap-0 p-0 sm:max-w-md">
        <SheetHeader className="border-b px-4 py-3.5">
          <SheetTitle className="pe-6 leading-snug">{routine?.name ?? 'Routine'}</SheetTitle>
          <SheetDescription>{routine ? describeTrigger(routine.trigger) : ''}</SheetDescription>
        </SheetHeader>
        {routine && (
          <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-4 py-4 text-[13px]">
            {routine.pausedReason && (
              <div className="flex gap-2 rounded-[10px] bg-warning/10 px-3 py-2.5 text-warning-foreground">
                <TriangleAlert className="mt-0.5 size-4 shrink-0" />
                <span className="text-pretty">{routine.pausedReason} Turn it back on once fixed.</span>
              </div>
            )}
            {canEdit && (
              <div className="flex flex-wrap gap-2">
                {!routine.followUp && (
                  <Button size="sm" disabled={run.isPending} onClick={() => run.mutate(routine.id)}>
                    {run.isPending ? <Spinner data-icon="inline-start" /> : <Play data-icon="inline-start" />}
                    {run.isPending ? 'Running…' : 'Run now'}
                  </Button>
                )}
                <Button size="sm" variant="outline" onClick={() => onEdit(routine)}>
                  <Pencil data-icon="inline-start" />
                  Edit
                </Button>
                <Button size="sm" variant="ghost" className="ms-auto" onClick={() => setConfirmDelete(true)}>
                  <Trash2 data-icon="inline-start" />
                  Delete
                </Button>
              </div>
            )}
            {routine.followUp ? (
              <>
                <FollowUps routine={routine.id} onOpen={onOpenGoal} />
                <section className="flex flex-col gap-1.5">
                  <h3 className="text-xs font-medium text-muted-foreground">What the AI gets done with the customer</h3>
                  <p className="text-pretty whitespace-pre-wrap text-foreground">{routine.instructions}</p>
                </section>
                <section className="flex flex-col gap-1.5">
                  <h3 className="text-xs font-medium text-muted-foreground">How it messages them</h3>
                  <ul className="flex flex-col gap-0.5 text-foreground">
                    {describeFollowUp(routine.followUp, routine.trigger).map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                </section>
              </>
            ) : (
              <>
                <section className="flex flex-col gap-1.5">
                  <h3 className="text-xs font-medium text-muted-foreground">What it does</h3>
                  <p className="text-pretty whitespace-pre-wrap text-foreground">{routine.instructions}</p>
                </section>
                <section className="flex flex-col gap-2">
                  <h3 className="text-xs font-medium text-muted-foreground">Runs</h3>
                  {isPending && <Skeleton className="h-32" />}
                  {runs?.length === 0 && <p className="text-muted-foreground">No runs yet.</p>}
                  {runs && runs.length > 0 && (
                    <ul className="flex flex-col divide-y rounded-[10px] border">
                      {runs.map((r) => (
                        <RunRow key={r.id} run={r} onWhy={() => setWhy(r.id)} />
                      ))}
                    </ul>
                  )}
                </section>
              </>
            )}
          </div>
        )}
      </SheetContent>
      <ExplainSheet messageId={null} routineRunId={why} onClose={() => setWhy(null)} />
      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete “{routine?.name}”?</AlertDialogTitle>
            <AlertDialogDescription>
              It stops running and its history goes. Ready-made routines can be added again from New routine.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => routine && remove.mutate(routine.id)}
              className="bg-destructive text-white hover:bg-destructive/90"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Sheet>
  )
}

function RunRow({ run, onWhy }: { run: RoutineRunItem; onWhy: () => void }) {
  const router = useRouter()
  const status = RUN_STATUS[run.status]
  const text = run.report || run.error
  return (
    <li className="flex flex-col gap-2 px-3 py-2.5">
      <div className="flex items-center gap-2">
        <Badge variant={status.tone}>{status.label}</Badge>
        <span className="text-xs text-muted-foreground">
          {format(new Date(run.startedAt), 'd MMM, HH:mm')} · {SOURCE[run.source]}
          {run.cost !== null && ` · ${formatUsd(run.cost)}`}
        </span>
        {run.hasTrace && (
          <button type="button" onClick={onWhy} className="ms-auto text-xs font-medium text-ai hover:underline">
            Why?
          </button>
        )}
      </div>
      {text && (
        <div className="text-pretty text-foreground">
          <Rich text={text} onLink={(href) => void router.navigate({ href })} />
        </div>
      )}
      {run.actions.length > 0 && (
        <Trace>
          {run.actions.map((a) => (
            <TraceLine key={`${a.kind}-${a.detail}`}>
              <TraceIcon>
                <ClipboardCheck className="text-ai" />
              </TraceIcon>
              <TraceTitle className="whitespace-normal">
                <span className="font-medium text-foreground">{ACTION_LABEL[a.kind] ?? a.kind}</span> · {a.detail}
              </TraceTitle>
            </TraceLine>
          ))}
        </Trace>
      )}
    </li>
  )
}
