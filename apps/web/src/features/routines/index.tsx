import { describeTrigger, plainText, type RoutineItem } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { formatDistanceToNowStrict } from 'date-fns'
import { LayoutGrid, MessagesSquare, Repeat } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { FollowUps } from '@/features/goals'
import { useAbility } from '@/hooks/use-ability'
import { goalsQuery, routinesQuery, routineTemplatesQuery, updateRoutine } from '@/lib/api'
import { CARD_GRID, Dot, isTimed, RoutineCard } from './card'
import { RUN_STATUS, shownStatus, wentWrong } from './routine-page'
import { TriggerIcon } from './trigger-icon'

export { TemplateGallery } from './templates'

/**
 * The shop's routines as cards, the same shape as the agent and skill cards: what it does, when, how its last run
 * went, and an on/off switch. A card opens the routine and its runs. Goals started in a chat, which no routine owns,
 * get one card at the end.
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
  const { data: templates = [] } = useQuery(routineTemplatesQuery)
  const { data: chatGoals = [] } = useQuery(goalsQuery({ status: 'all', routine: 'none' }))
  const [chatsOpen, setChatsOpen] = useState(false)
  const timed = (routines ?? []).filter(isTimed)
  const chatGoalsRunning = chatGoals.filter((g) => g.status === 'active').length
  // What it does: its template's line, else the first line of what the agent is told.
  const doesOf = (r: RoutineItem) =>
    templates.find((t) => t.key === r.templateKey)?.description ||
    plainText(r.instructions)
      .split('\n')
      .find((l) => l.trim()) ||
    ''
  const toggle = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) => updateRoutine(id, { enabled }),
    onSuccess: (saved) => {
      toast.success(`${saved.name} ${saved.enabled ? 'on' : 'off'}`)
      void queryClient.invalidateQueries({ queryKey: ['routines'] })
    },
    onError: (err) => toast.error(err.message),
  })

  if (isPending) return <Skeleton className="h-40 rounded-[10px]" />
  if (timed.length === 0 && chatGoals.length === 0)
    return (
      <div className="flex flex-col items-center gap-2 rounded-[10px] border border-dashed px-6 py-12 text-center">
        <Repeat className="size-5 text-muted-foreground" />
        <span className="font-medium text-foreground">No routines yet</span>
        <Button size="sm" variant="outline" className="mt-1" onClick={onBrowse}>
          <LayoutGrid data-icon="inline-start" />
          Browse prebuilt
        </Button>
      </div>
    )
  return (
    <>
      <ul aria-label="Your routines" className={CARD_GRID}>
        {timed.map((r) => (
          <RoutineCard
            key={r.id}
            icon={<TriggerIcon trigger={r.trigger} size="lg" />}
            name={r.name}
            does={doesOf(r)}
            when={describeTrigger(r.trigger)}
            off={!r.enabled}
            onOpen={() => onOpen(r.id)}
            status={<LastRun routine={r} />}
            action={
              <Switch
                checked={r.enabled}
                disabled={!canEdit || toggle.isPending}
                onCheckedChange={(enabled) => toggle.mutate({ id: r.id, enabled })}
                aria-label={`${r.name} on or off`}
              />
            }
          />
        ))}
        {chatGoals.length > 0 && (
          <RoutineCard
            icon={
              <span className="flex size-10 shrink-0 items-center justify-center rounded-[10px] border bg-background text-muted-foreground">
                <MessagesSquare className="size-4.5" />
              </span>
            }
            name="Goals from chats"
            does="Given by a teammate or promised by the AI in a chat"
            when="When a chat starts one"
            onOpen={() => setChatsOpen(true)}
            status={
              <Dot tone={chatGoalsRunning ? 'on' : 'off'}>
                {chatGoalsRunning ? `${chatGoalsRunning} running` : 'None running'}
              </Dot>
            }
          />
        )}
      </ul>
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

/** "Reported 13 hours ago": red when it failed or got stuck, "Needs you" until a run that left something is opened. */
function LastRun({ routine: r }: { routine: RoutineItem }) {
  if (!r.enabled) return <Dot tone="off">Off</Dot>
  if (r.pausedReason) return <Dot tone="warn">Paused after failing</Dot>
  const run = r.lastRun
  if (!run) return <Dot tone="on">Not run yet</Dot>
  const status = shownStatus(run)
  const ago = formatDistanceToNowStrict(new Date(run.startedAt), { addSuffix: true })
  if (status === 'running')
    return (
      <Dot tone="on" live>
        Running now
      </Dot>
    )
  if (wentWrong(status)) return <Dot tone="bad">{`${RUN_STATUS[status].label} ${ago}`}</Dot>
  if (run.outcome === 'needs_you' && !run.seen) return <Dot tone="needs">{`Needs you · ${ago}`}</Dot>
  return <Dot tone="on">{`${RUN_STATUS[status].label} ${ago}`}</Dot>
}
