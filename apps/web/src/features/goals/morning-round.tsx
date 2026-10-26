import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { format } from 'date-fns'
import { ClipboardCheck, Sunrise } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { Trace, TraceIcon, TraceLine, TraceTitle } from '@/components/ui/trace'
import { ExplainSheet } from '@/features/inbox/explain-sheet'
import { useAbility } from '@/hooks/use-ability'
import { autopilotQuery, roundsQuery, runRound } from '@/lib/api'

/** The ops agent's latest morning round: its report, what it did, and a way to run it again. */
export function MorningRound() {
  const queryClient = useQueryClient()
  const canRun = useAbility().can('update', 'Workspace')
  const { data: rounds = [] } = useQuery(roundsQuery)
  const { data: rules } = useQuery(autopilotQuery)
  const [why, setWhy] = useState<string | null>(null)
  const run = useMutation({
    mutationFn: runRound,
    onSuccess: () => {
      toast.success('Morning round done')
      void queryClient.invalidateQueries({ queryKey: ['rounds'] })
      void queryClient.invalidateQueries({ queryKey: ['goals'] })
    },
    onError: (err) => toast.error(err.message),
  })
  const latest = rounds[0]
  const on = rules?.morningRound.enabled
  return (
    <section className="flex flex-col gap-3 rounded-[12px] border p-4">
      <div className="flex items-center gap-2.5">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-[8px] bg-ai-soft text-ai">
          <Sunrise className="size-4" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-sm font-semibold text-foreground">Morning round</span>
          <span className="text-xs text-muted-foreground">
            {latest
              ? `${latest.status === 'running' ? 'Running now' : `Last run ${format(new Date(latest.createdAt), 'd MMM, HH:mm')}`}`
              : on
                ? `Every day at ${rules?.morningRound.time}, before your Telegram summary`
                : 'Off. Turn it on in the rules.'}
          </span>
        </span>
        {latest?.hasTrace && (
          <button
            type="button"
            onClick={() => setWhy(latest.id)}
            className="text-xs font-medium text-ai hover:underline"
          >
            Why?
          </button>
        )}
        {canRun && (
          <Button variant="outline" size="sm" disabled={run.isPending} onClick={() => run.mutate()}>
            {run.isPending && <Spinner data-icon="inline-start" />}
            {run.isPending ? 'Looking over the shop…' : 'Run now'}
          </Button>
        )}
      </div>
      {latest?.report && <p className="text-pretty whitespace-pre-wrap text-foreground">{latest.report}</p>}
      {latest && latest.actions.length > 0 && (
        <Trace className="border-t pt-3">
          {latest.actions.map((a) => (
            <TraceLine key={`${a.kind}-${a.detail}`}>
              <TraceIcon>
                <ClipboardCheck className="text-ai" />
              </TraceIcon>
              <TraceTitle className="whitespace-normal">
                <span className="font-medium text-foreground">
                  {a.kind === 'reminded' ? 'Reminded' : a.kind === 'assigned' ? 'Assigned' : 'Started a goal'}
                </span>{' '}
                · {a.detail}
              </TraceTitle>
            </TraceLine>
          ))}
        </Trace>
      )}
      {!latest && (
        <p className="text-muted-foreground">
          Once a day the AI looks over waiting chats, orders awaiting approval, stock that is running out and stuck
          goals. It reminds the right teammate, assigns waiting chats and starts follow-ups, then tells you what needs
          you.
        </p>
      )}
      <ExplainSheet messageId={null} roundId={why} onClose={() => setWhy(null)} />
    </section>
  )
}
