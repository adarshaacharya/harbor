import type { RoutineOutcome } from '@omni/shared'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Inbox } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { markRoutineUpdatesSeen, routineUpdatesQuery, routineUpdatesUnreadQuery } from '@/lib/api'
import { cn } from '@/lib/utils'
import { preview, when } from './routine-page'

/** How a run went, kept apart from whether it ran: only "Needs you" and "Failed" stand out. */
export const OUTCOME: Record<RoutineOutcome, { label: string; tone: 'warning' | 'outline' | 'muted' | 'danger' }> = {
  needs_you: { label: 'Needs you', tone: 'warning' },
  found: { label: 'Found something', tone: 'outline' },
  nothing: { label: 'Nothing to do', tone: 'muted' },
  failed: { label: 'Failed', tone: 'danger' },
}

/** Every routine's runs in one list, newest first; a dot until opened. */
export function RoutineUpdates({ onBrowse }: { onBrowse: () => void }) {
  const queryClient = useQueryClient()
  const { data, isPending, hasNextPage, fetchNextPage, isFetchingNextPage } = useInfiniteQuery(routineUpdatesQuery)
  const { data: unread } = useQuery(routineUpdatesUnreadQuery)
  const updates = data?.pages.flat() ?? []
  const readAll = useMutation({
    mutationFn: markRoutineUpdatesSeen,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['routines', 'updates'] }),
    onError: (err) => toast.error(err.message),
  })

  if (isPending) return <Skeleton className="h-60 rounded-xl" />
  if (updates.length === 0)
    return (
      <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed px-6 py-10 text-center">
        <Inbox className="size-5 text-muted-foreground" />
        <span className="font-medium text-foreground">No updates yet</span>
        <span className="text-muted-foreground">What your routines find shows up here.</span>
        <Button size="sm" variant="outline" className="mt-1" onClick={onBrowse}>
          See your routines
        </Button>
      </div>
    )

  return (
    <div className="flex flex-col gap-2">
      <div className="flex justify-end">
        <Button
          size="sm"
          variant="ghost"
          disabled={!unread?.unread || readAll.isPending}
          onClick={() => readAll.mutate()}
        >
          Mark all read
        </Button>
      </div>
      <ul className="flex flex-col divide-y rounded-xl border">
        {updates.map(({ routineId, routineName, run }) => {
          const outcome = run.outcome ? OUTCOME[run.outcome] : null
          return (
            <li key={run.id}>
              <Link
                to="/routines/$routineId/runs/$runId"
                params={{ routineId, runId: run.id }}
                className="flex w-full items-start gap-3 px-4 py-3 text-start transition-colors hover:bg-accent/60"
              >
                <span
                  aria-hidden="true"
                  className={cn('mt-1.5 size-1.5 shrink-0 rounded-full', run.seen ? 'bg-transparent' : 'bg-primary')}
                />
                {!run.seen && <span className="sr-only">Unread:</span>}
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className={cn('min-w-0 truncate text-foreground', !run.seen && 'font-medium')}>
                      {routineName}
                    </span>
                    {outcome && <Badge variant={outcome.tone}>{outcome.label}</Badge>}
                  </div>
                  <span
                    className={cn(
                      'truncate text-xs',
                      run.outcome === 'failed' ? 'text-destructive' : 'text-muted-foreground',
                    )}
                  >
                    {preview(run)}
                  </span>
                </div>
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{when(run.startedAt)}</span>
              </Link>
            </li>
          )
        })}
        {hasNextPage && (
          <li>
            <button
              type="button"
              disabled={isFetchingNextPage}
              onClick={() => void fetchNextPage()}
              className="w-full px-4 py-2.5 text-start text-xs font-medium text-muted-foreground hover:bg-accent/60 hover:text-foreground"
            >
              {isFetchingNextPage ? 'Loading…' : 'Show more'}
            </button>
          </li>
        )}
      </ul>
    </div>
  )
}
