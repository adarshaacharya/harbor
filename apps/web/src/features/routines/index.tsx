import { describeTrigger } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { format, formatDistanceToNowStrict } from 'date-fns'
import { LayoutGrid, MessagesSquare, Repeat } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { initialOf } from '@/features/agents/meta'
import { useAgents } from '@/features/agents/use-agents'
import { FollowUps } from '@/features/goals'
import { useAbility } from '@/hooks/use-ability'
import { goalsQuery, routinesQuery, updateRoutine } from '@/lib/api'
import { cn } from '@/lib/utils'
import { RUN_DOT, RUN_STATUS } from './routine-page'
import { TriggerIcon } from './trigger-icon'

export { TemplateGallery } from './templates'

/**
 * The shop's routines, each with its last run (or who it is messaging now) and an on/off switch. Opening one shows
 * its runs. Goals started in a chat, which no routine owns, get one row at the end.
 */
export function RoutineList({
  onOpen,
  onBrowse,
  onOpenGoal,
}: {
  onOpen: (id: string) => void
  onBrowse: () => void
  onOpenGoal: (goalId: string) => void
}) {
  const queryClient = useQueryClient()
  const canEdit = useAbility().can('update', 'Workspace')
  const { data: routines, isPending } = useQuery(routinesQuery)
  const { data: chatGoals = [] } = useQuery(goalsQuery({ status: 'all', routine: 'none' }))
  const [chatsOpen, setChatsOpen] = useState(false)
  // Which agent's jobs to show; customer follow-ups are the sales agent's.
  const [agent, setAgent] = useState<string>('all')
  const { agents, nameOf } = useAgents()
  const agentOf = (r: { agentKey: string; followUp: unknown }) => (r.followUp ? 'sales' : r.agentKey)
  // Autopilot is jobs at set times; reacting to events lives on each agent's Triggers tab.
  const timed = (routines ?? []).filter((r) => !r.followUp && r.trigger.type !== 'event')
  const shown = timed.filter((r) => agent === 'all' || agentOf(r) === agent)
  const used = agents.filter((a) => timed.some((r) => agentOf(r) === a.id))
  const chatGoalsRunning = chatGoals.filter((g) => g.status === 'active').length
  const toggle = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) => updateRoutine(id, { enabled }),
    onSuccess: (saved) => {
      toast.success(`${saved.name} ${saved.enabled ? 'on' : 'off'}`)
      void queryClient.invalidateQueries({ queryKey: ['routines'] })
    },
    onError: (err) => toast.error(err.message),
  })

  return (
    <>
      {isPending && <Skeleton className="h-40 rounded-[12px]" />}
      {routines && timed.length === 0 && chatGoals.length === 0 && (
        <div className="flex flex-col items-center gap-2 rounded-[12px] border border-dashed px-6 py-12 text-center">
          <span className="flex size-10 items-center justify-center rounded-xl bg-muted text-muted-foreground">
            <Repeat className="size-5" />
          </span>
          <span className="font-medium text-foreground">No jobs yet</span>
          <span className="max-w-96 text-pretty text-muted-foreground">
            Jobs an agent does at set times, like a morning check or a weekly report. To react when something happens,
            open an agent’s Triggers.
          </span>
          <Button size="sm" variant="outline" className="mt-2" onClick={onBrowse}>
            <LayoutGrid data-icon="inline-start" />
            Browse templates
          </Button>
        </div>
      )}
      {routines && (timed.length > 0 || chatGoals.length > 0) && (
        <div className="flex flex-col gap-6">
          {used.length > 1 && (
            <fieldset aria-label="Agent" className="flex flex-wrap gap-1">
              {[{ id: 'all', name: 'All agents' }, ...used].map((a) => (
                <button
                  key={a.id}
                  type="button"
                  aria-pressed={agent === a.id}
                  onClick={() => setAgent(a.id)}
                  className={cn(
                    'h-7 rounded-full px-2.5 text-xs font-medium transition-colors',
                    agent === a.id
                      ? 'bg-muted text-foreground'
                      : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                  )}
                >
                  {a.name}
                </button>
              ))}
            </fieldset>
          )}
          {(
            [
              { title: 'Jobs', hint: 'At set times', items: shown },
              { title: 'For customers', hint: 'Follow-ups started in a chat', items: [] },
            ] as const
          ).map((group) =>
            group.items.length === 0 && (group.title === 'Jobs' || chatGoals.length === 0) ? null : (
              <section key={group.title} className="flex flex-col gap-2">
                <h2 className="flex items-baseline gap-2 text-sm font-semibold text-foreground">
                  {group.title}
                  <span className="text-xs font-normal text-muted-foreground">{group.hint}</span>
                </h2>
                <ul className="flex flex-col divide-y overflow-hidden rounded-[12px] border">
                  {group.items.map((r) => (
                    <li key={r.id} className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-accent/60">
                      <button
                        type="button"
                        onClick={() => onOpen(r.id)}
                        className="flex min-w-0 flex-1 items-center gap-3 text-start"
                      >
                        <TriggerIcon
                          trigger={r.trigger}
                          className={cn(!r.enabled && 'bg-muted text-muted-foreground')}
                        />
                        <span className="flex min-w-0 flex-col gap-0.5">
                          <span
                            className={cn(
                              'truncate font-medium',
                              r.enabled ? 'text-foreground' : 'text-muted-foreground',
                            )}
                          >
                            {r.name}
                          </span>
                          <span className="truncate text-xs text-muted-foreground">
                            {r.pausedReason ? (
                              <span className="text-warning-foreground">Paused after failing</span>
                            ) : (
                              describeTrigger(r.trigger)
                            )}
                            {r.followUp
                              ? r.running > 0 &&
                                ` · messaging ${r.running} ${r.running === 1 ? 'customer' : 'customers'}`
                              : r.lastRun && (
                                  <>
                                    {' · '}
                                    {RUN_STATUS[r.lastRun.status].label.toLowerCase()}{' '}
                                    {formatDistanceToNowStrict(new Date(r.lastRun.startedAt), { addSuffix: true })}
                                  </>
                                )}
                          </span>
                        </span>
                        <span className="ms-auto hidden shrink-0 items-center gap-1.5 text-xs text-muted-foreground md:flex">
                          <span className="flex size-5 items-center justify-center rounded-md bg-muted text-[10px] font-semibold text-foreground">
                            {initialOf(nameOf(agentOf(r)))}
                          </span>
                          {nameOf(agentOf(r))}
                        </span>
                      </button>
                      {!r.followUp && r.recentRuns.length > 0 && (
                        <span className="hidden items-center gap-0.75 sm:flex" title="Last runs">
                          {r.recentRuns.map((run) => (
                            <span
                              key={run.id}
                              title={`${RUN_STATUS[run.status].label} · ${format(new Date(run.startedAt), 'd MMM, HH:mm')}`}
                              className={cn('size-1.5 rounded-full', RUN_DOT[run.status])}
                            />
                          ))}
                        </span>
                      )}
                      <Switch
                        checked={r.enabled}
                        disabled={!canEdit || toggle.isPending}
                        onCheckedChange={(enabled) => toggle.mutate({ id: r.id, enabled })}
                        aria-label={`${r.name} on or off`}
                      />
                    </li>
                  ))}
                  {group.title === 'For customers' && chatGoals.length > 0 && (
                    <li className="transition-colors hover:bg-accent/60">
                      <button
                        type="button"
                        onClick={() => setChatsOpen(true)}
                        className="flex w-full items-center gap-3 px-4 py-3 text-start"
                      >
                        <span className="flex size-8 shrink-0 items-center justify-center rounded-[8px] bg-muted text-muted-foreground">
                          <MessagesSquare className="size-4" />
                        </span>
                        <span className="flex min-w-0 flex-col gap-0.5">
                          <span className="truncate font-medium text-foreground">Goals from chats</span>
                          <span className="truncate text-xs text-muted-foreground">
                            Given by a teammate or promised by the AI in a chat
                            {chatGoalsRunning > 0 && ` · ${chatGoalsRunning} running`}
                          </span>
                        </span>
                      </button>
                    </li>
                  )}
                </ul>
              </section>
            ),
          )}
        </div>
      )}
      <Sheet open={chatsOpen} onOpenChange={setChatsOpen}>
        <SheetContent className="flex w-full flex-col gap-0 p-0 sm:max-w-md">
          <SheetHeader className="border-b px-4 py-3.5">
            <SheetTitle>Goals from chats</SheetTitle>
            <SheetDescription>
              A teammate used “Give the AI a goal”, or the AI promised a customer to get back to them.
            </SheetDescription>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 text-[13px]">
            <FollowUps routine="none" onOpen={onOpenGoal} />
          </div>
        </SheetContent>
      </Sheet>
    </>
  )
}
