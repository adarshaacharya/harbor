import { formatMoney, type GoalItem } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { formatDistanceToNowStrict } from 'date-fns'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useAbility } from '@/hooks/use-ability'
import { goalStatsQuery, goalsQuery, stopGoal, workspaceQuery } from '@/lib/api'
import { cn } from '@/lib/utils'
import { GOAL_STATUS_LABEL, nextStep } from './labels'

const ENDED_TONE: Record<Exclude<GoalItem['status'], 'active'>, string> = {
  done: 'text-success',
  failed: 'text-destructive',
  cancelled: 'text-muted-foreground',
}

/**
 * Who a follow-up routine is working on now and who it finished, with its last 30 days in one line. `routine` is
 * a routine id, or "none" for goals a teammate or the AI started in a chat.
 */
export function FollowUps({
  routine,
  onOpen,
  hideStats = false,
}: {
  routine: string | 'none'
  onOpen: (goalId: string) => void
  /** The page shows the numbers itself. */
  hideStats?: boolean
}) {
  const queryClient = useQueryClient()
  const canStop = useAbility().can('update', 'Conversation')
  const { data: running, isPending } = useQuery(goalsQuery({ status: 'active', routine }))
  const { data: ended } = useQuery(goalsQuery({ status: 'ended', routine }))
  const { data: stats } = useQuery(goalStatsQuery(routine))
  const { data: workspace } = useQuery(workspaceQuery)
  const stop = useMutation({
    mutationFn: stopGoal,
    onSuccess: () => {
      toast.success('Stopped')
      void queryClient.invalidateQueries({ queryKey: ['goals'] })
      void queryClient.invalidateQueries({ queryKey: ['routines'] })
    },
    onError: (err) => toast.error(err.message),
  })

  const row = (goal: GoalItem) => (
    <li key={goal.id} className="flex items-center gap-2 px-3 py-2.5">
      <button type="button" onClick={() => onOpen(goal.id)} className="flex min-w-0 flex-1 flex-col gap-0.5 text-start">
        <span className="truncate font-medium text-foreground">
          {goal.contactName ?? 'Customer'}
          {goal.orderNumber && <span className="font-normal text-muted-foreground"> · order #{goal.orderNumber}</span>}
        </span>
        <span
          className={cn(
            'truncate text-xs',
            goal.status === 'active' ? 'text-muted-foreground' : ENDED_TONE[goal.status],
          )}
        >
          {goal.status === 'active'
            ? `${nextStep(goal)}${goal.maxAttempts > 1 ? ` · ${goal.attempts} of ${goal.maxAttempts} messages` : ''}`
            : `${goal.outcome ?? GOAL_STATUS_LABEL[goal.status]} · ${formatDistanceToNowStrict(new Date(goal.completedAt ?? goal.createdAt), { addSuffix: true })}`}
        </span>
      </button>
      {goal.status === 'active' && canStop && (
        <Button
          size="sm"
          variant="ghost"
          className="h-7"
          disabled={stop.isPending}
          onClick={() => stop.mutate(goal.id)}
        >
          Stop
        </Button>
      )}
    </li>
  )

  return (
    <div className="flex flex-col gap-5">
      <section className="flex flex-col gap-2">
        <h3 className="text-xs font-medium text-muted-foreground">Working on now</h3>
        {isPending && <Skeleton className="h-16" />}
        {running?.length === 0 && <p className="text-muted-foreground">Nobody right now.</p>}
        {running && running.length > 0 && (
          <ul className="flex flex-col divide-y rounded-[10px] border">{running.map(row)}</ul>
        )}
      </section>
      {ended && ended.length > 0 && (
        <section className="flex flex-col gap-2">
          <h3 className="text-xs font-medium text-muted-foreground">Finished</h3>
          <ul className="flex flex-col divide-y rounded-[10px] border">{ended.slice(0, 20).map(row)}</ul>
        </section>
      )}
      {!hideStats && stats && stats.done + stats.failed > 0 && (
        <p className="text-xs text-muted-foreground tabular-nums">
          Last 30 days: {stats.done} reached · {stats.failed} needed a teammate
          {stats.paid > 0 && ` · ${formatMoney(stats.paid, workspace?.currency ?? 'USD')} paid after reminders`}
        </p>
      )}
    </div>
  )
}
