import { describeTrigger, type RoutineItem } from '@omni/shared'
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
import { goalsQuery, routinesQuery, updateRoutine } from '@/lib/api'
import { cn } from '@/lib/utils'
import { RoutineSheet, RUN_STATUS } from './routine-sheet'
import { TriggerIcon } from './trigger-icon'

export { RoutineDialog, type RoutineDraft } from './routine-dialog'
export { TemplateGallery } from './templates'

/**
 * The shop's routines, each with its last run (or who it is messaging now) and an on/off switch. Opening one shows
 * its runs. Goals started in a chat, which no routine owns, get one row at the end.
 */
export function RoutineList({
  openId,
  onOpen,
  onEdit,
  onBrowse,
  onOpenGoal,
}: {
  openId: string | null
  onOpen: (id: string | null) => void
  onEdit: (routine: RoutineItem) => void
  onBrowse: () => void
  onOpenGoal: (goalId: string) => void
}) {
  const queryClient = useQueryClient()
  const canEdit = useAbility().can('update', 'Workspace')
  const { data: routines, isPending } = useQuery(routinesQuery)
  const { data: chatGoals = [] } = useQuery(goalsQuery({ status: 'all', routine: 'none' }))
  const [chatsOpen, setChatsOpen] = useState(false)
  const chatGoalsRunning = chatGoals.filter((g) => g.status === 'active').length
  const toggle = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) => updateRoutine(id, { enabled }),
    onSuccess: (saved) => {
      toast.success(`${saved.name} ${saved.enabled ? 'on' : 'off'}`)
      void queryClient.invalidateQueries({ queryKey: ['routines'] })
    },
    onError: (err) => toast.error(err.message),
  })
  const open = routines?.find((r) => r.id === openId) ?? null

  return (
    <>
      {isPending && <Skeleton className="h-40 rounded-[12px]" />}
      {routines?.length === 0 && (
        <div className="flex flex-col items-center gap-2 rounded-[12px] border border-dashed px-6 py-12 text-center">
          <span className="flex size-10 items-center justify-center rounded-xl bg-ai-soft text-ai">
            <Repeat className="size-5" />
          </span>
          <span className="font-medium text-foreground">No routines yet</span>
          <span className="max-w-96 text-pretty text-muted-foreground">
            Routines are jobs the AI does on a schedule or when something happens, like a morning check or a weekly
            report.
          </span>
          <Button size="sm" variant="outline" className="mt-2" onClick={onBrowse}>
            <LayoutGrid data-icon="inline-start" />
            Browse templates
          </Button>
        </div>
      )}
      {routines && routines.length > 0 && (
        <ul className="flex flex-col divide-y overflow-hidden rounded-[12px] border">
          {routines.map((r) => (
            <li key={r.id} className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-accent/60">
              <button
                type="button"
                onClick={() => onOpen(r.id)}
                className="flex min-w-0 flex-1 items-center gap-3 text-start"
              >
                <TriggerIcon trigger={r.trigger} className={cn(!r.enabled && 'bg-muted text-muted-foreground')} />
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className={cn('truncate font-medium', r.enabled ? 'text-foreground' : 'text-muted-foreground')}>
                    {r.name}
                  </span>
                  <span className="truncate text-xs text-muted-foreground">
                    {r.pausedReason ? (
                      <span className="text-warning-foreground">Paused after failing</span>
                    ) : (
                      describeTrigger(r.trigger)
                    )}
                    {r.followUp
                      ? r.running > 0 && ` · messaging ${r.running} ${r.running === 1 ? 'customer' : 'customers'}`
                      : r.lastRun && (
                          <>
                            {' · '}
                            {RUN_STATUS[r.lastRun.status].label.toLowerCase()}{' '}
                            {formatDistanceToNowStrict(new Date(r.lastRun.startedAt), { addSuffix: true })}
                          </>
                        )}
                  </span>
                </span>
              </button>
              <Switch
                checked={r.enabled}
                disabled={!canEdit || toggle.isPending}
                onCheckedChange={(enabled) => toggle.mutate({ id: r.id, enabled })}
                aria-label={`${r.name} on or off`}
                className="data-[state=checked]:bg-ai"
              />
            </li>
          ))}
          {chatGoals.length > 0 && (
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
      )}
      <RoutineSheet
        routine={open}
        onOpenGoal={onOpenGoal}
        onClose={() => onOpen(null)}
        onEdit={(routine) => {
          onOpen(null)
          onEdit(routine)
        }}
      />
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
