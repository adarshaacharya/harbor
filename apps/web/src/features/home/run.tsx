import type { AiDayRun, ShopChange } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { differenceInSeconds, format } from 'date-fns'
import { CircleAlert, CircleCheck, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { aiDayRunQuery, undoChange, undoSettingChange } from '@/lib/api'

const took = (run: AiDayRun['run']) => {
  if (!run.finishedAt) return 'running'
  const s = differenceInSeconds(new Date(run.finishedAt), new Date(run.startedAt))
  return s < 60 ? `${s} sec` : `${Math.round(s / 60)} min`
}

/**
 * One routine run beside the AI's day: each step it took, where it stopped and why, what it changed in the shop
 * (each with Undo while it's still the latest change), and a link to the whole run.
 */
export function RunBody({ runId, onClose }: { runId: string; onClose?: () => void }) {
  const { data, isPending } = useQuery(aiDayRunQuery(runId))
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-14 shrink-0 items-center gap-2.5 border-b px-5">
        <span className="truncate text-sm font-semibold text-foreground">{data?.name ?? ' '}</span>
        <div className="flex-1" />
        {data && (
          <Button asChild size="sm" variant="outline">
            <Link to="/routines/$routineId/runs/$runId" params={{ routineId: data.routineId, runId }}>
              Open the run
            </Link>
          </Button>
        )}
        {onClose && (
          <Button size="icon-sm" variant="ghost" aria-label="Close" onClick={onClose}>
            <X />
          </Button>
        )}
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-5 py-5">
        {isPending || !data ? <Skeleton className="h-40 rounded-xl" /> : <Run data={data} />}
      </div>
    </div>
  )
}

function Run({ data }: { data: AiDayRun }) {
  const { run } = data
  const failed = run.status === 'failed'
  const meta = [
    format(new Date(run.startedAt), 'h:mm a'),
    took(run),
    run.cost != null ? `$${run.cost.toFixed(run.cost < 0.01 ? 4 : 2)}` : null,
  ].filter(Boolean)
  const report = run.report.trim()
  return (
    <>
      <p className="text-xs text-muted-foreground">Routine · {meta.join(' · ')}</p>

      {run.actions.length > 0 || failed ? (
        <ol aria-label="Steps" className="flex flex-col gap-3.5">
          {run.actions.map((a, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: steps have no id and never reorder
            <li key={i} className="flex gap-2.5">
              <CircleCheck className="mt-px size-4 shrink-0 text-success" />
              <span className="text-pretty text-foreground">{a.detail || a.kind}</span>
            </li>
          ))}
          {failed && (
            <li className="flex gap-2.5">
              <CircleAlert className="mt-px size-4 shrink-0 text-destructive" />
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="font-medium text-foreground">Stopped here</span>
                <span className="text-pretty text-muted-foreground">{run.error ?? 'It didn’t finish.'}</span>
              </span>
            </li>
          )}
        </ol>
      ) : (
        <p className="text-muted-foreground">{run.status === 'quiet' ? 'Nothing needed doing.' : 'No steps.'}</p>
      )}

      {report && (
        <div className="flex flex-col gap-1.5 rounded-lg border bg-background p-3">
          <span className="text-xs text-muted-foreground">What it reported</span>
          <p className="line-clamp-[12] whitespace-pre-line text-pretty text-foreground/90">{report}</p>
        </div>
      )}

      {data.changes.length > 0 && (
        <section className="flex flex-col gap-2">
          <h3 className="text-xs text-muted-foreground">What it changed</h3>
          <ul className="flex flex-col divide-y rounded-lg border">
            {data.changes.map((c) => (
              <Change key={c.id} change={c} runId={run.id} />
            ))}
          </ul>
        </section>
      )}
    </>
  )
}

function Change({ change, runId }: { change: ShopChange; runId: string }) {
  const queryClient = useQueryClient()
  const undo = useMutation({
    mutationFn: async () => {
      if (change.undo && 'revision' in change.undo) await undoSettingChange(change.undo.revision)
      else if (change.undo) await undoChange(change.undo.batch)
    },
    onSuccess: async () => {
      toast.success('Undone')
      await queryClient.invalidateQueries({ queryKey: ['ai-day', 'run', runId] })
    },
    onError: (e) => toast.error(e.message),
  })
  return (
    <li className="flex items-center gap-3 px-3 py-2">
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-medium text-foreground">{change.item}</span>
        <span className="truncate text-xs text-muted-foreground">{change.reason ?? change.what.join(', ')}</span>
      </span>
      {change.undone ? (
        <span className="text-xs text-muted-foreground">Undone</span>
      ) : (
        change.undo && (
          <Button size="xs" variant="outline" disabled={undo.isPending} onClick={() => undo.mutate()}>
            Undo
          </Button>
        )
      )}
    </li>
  )
}
