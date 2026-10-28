import { describeTrigger, type RoutineItem } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { formatDistanceToNowStrict } from 'date-fns'
import { LayoutGrid, Repeat } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { useAbility } from '@/hooks/use-ability'
import { routinesQuery, updateRoutine } from '@/lib/api'
import { cn } from '@/lib/utils'
import { RoutineSheet, RUN_STATUS } from './routine-sheet'
import { TriggerIcon } from './trigger-icon'

export { RoutineDialog, type RoutineDraft } from './routine-dialog'
export { TemplateGallery } from './templates'

/** The shop's routines, each with its last run and an on/off switch. Opening one shows its runs. */
export function RoutineList({
  openId,
  onOpen,
  onEdit,
  onBrowse,
}: {
  openId: string | null
  onOpen: (id: string | null) => void
  onEdit: (routine: RoutineItem) => void
  onBrowse: () => void
}) {
  const queryClient = useQueryClient()
  const canEdit = useAbility().can('update', 'Workspace')
  const { data: routines, isPending } = useQuery(routinesQuery)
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
                    {r.lastRun && (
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
        </ul>
      )}
      <RoutineSheet
        routine={open}
        onClose={() => onOpen(null)}
        onEdit={(routine) => {
          onOpen(null)
          onEdit(routine)
        }}
      />
    </>
  )
}
