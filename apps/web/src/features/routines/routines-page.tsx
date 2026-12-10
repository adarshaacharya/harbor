import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useSearch } from '@tanstack/react-router'
import { Pause, Play, Plus } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { PageHeader } from '@/components/layout/page-header'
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
import { Button } from '@/components/ui/button'
import { GoalSheet } from '@/features/goals/goal-sheet'
import { useAbility } from '@/hooks/use-ability'
import { routinesQuery, routinesStateQuery, routineTemplatesQuery, setRoutinesPaused } from '@/lib/api'
import { cn } from '@/lib/utils'
import { RoutineList, TemplateGallery } from '.'
import { isTimed } from './card'

type Tab = 'routines' | 'templates'

/**
 * Routines: work the agents do at set times, as cards (the shop's own, and prebuilt ones to add), like the Agents
 * page. Each routine's page lists its runs; a run that waits on the owner is on Home too.
 */
export function RoutinesPage() {
  const search = useSearch({ from: '/_authenticated/routines/' })
  const navigate = useNavigate()
  const tab = search.tab ?? 'routines'
  const canEdit = useAbility().can('update', 'Workspace')
  const { data: routines } = useQuery(routinesQuery)

  const { data: templates } = useQuery(routineTemplatesQuery)

  const show = (next: Tab) =>
    navigate({ to: '/routines', search: { tab: next === 'routines' ? undefined : next }, replace: true })
  const views: { value: Tab; label: string; count?: number }[] = [
    { value: 'routines', label: 'Your routines', count: routines?.filter(isTimed).length },
    { value: 'templates', label: 'Prebuilt', count: templates?.filter(isTimed).length },
  ]

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto text-[13px]">
      <PageHeader
        title="Routines"
        description="Work your agents do at set times. Reacting to events is on each agent’s Triggers."
        actions={
          canEdit && (
            <>
              <PauseAll />
              <Button size="sm" onClick={() => navigate({ to: '/routines/new' })} className="max-md:h-10">
                <Plus data-icon="inline-start" />
                <span className="md:hidden">New</span>
                <span className="max-md:hidden">New routine</span>
              </Button>
            </>
          )
        }
      />
      <div className="flex px-4 pt-4 md:px-6">
        <nav aria-label="Your routines or prebuilt" className="flex rounded-lg bg-muted p-0.5">
          {views.map((v) => (
            <button
              key={v.value}
              type="button"
              aria-current={tab === v.value ? 'page' : undefined}
              onClick={() => show(v.value)}
              className={cn(
                'flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition-colors',
                tab === v.value
                  ? 'bg-background text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {v.label}
              {v.count !== undefined && (
                <span className="text-xs font-normal text-muted-foreground tabular-nums">{v.count}</span>
              )}
            </button>
          ))}
        </nav>
      </div>
      <div className="flex flex-col gap-5 px-4 pt-4 pb-12 md:px-6">
        {tab === 'routines' && (
          <RoutineList
            onOpen={(routineId) => navigate({ to: '/routines/$routineId', params: { routineId } })}
            onBrowse={() => show('templates')}
            onOpenGoal={(goal) => navigate({ to: '/routines', search: (prev) => ({ ...prev, goal }) })}
          />
        )}
        {tab === 'templates' && (
          <TemplateGallery
            onCustomize={(template) => navigate({ to: '/routines/new', search: { template: template.key } })}
            onOpenAdded={(key) => {
              const added = routines?.find((r) => r.templateKey === key)
              if (added) void navigate({ to: '/routines/$routineId', params: { routineId: added.id } })
              else show('routines')
            }}
          />
        )}
      </div>
      <GoalSheet
        goalId={search.goal ?? null}
        onClose={() => navigate({ to: '/routines', search: (prev) => ({ ...prev, goal: undefined }) })}
      />
    </div>
  )
}

/** Pause every routine at once (and resume): nothing scheduled or event-started runs meanwhile; a manual run still does. */
function PauseAll() {
  const queryClient = useQueryClient()
  const { data } = useQuery(routinesStateQuery)
  const [asking, setAsking] = useState(false)
  const toggle = useMutation({
    mutationFn: setRoutinesPaused,
    onSuccess: (next) => {
      queryClient.setQueryData(routinesStateQuery.queryKey, next)
      toast.success(next.paused ? 'All routines paused' : 'Routines running again')
    },
    onError: (err) => toast.error(err.message),
  })
  if (!data) return null
  return (
    <>
      <Button
        size="sm"
        variant="outline"
        disabled={toggle.isPending}
        onClick={() => (data.paused ? toggle.mutate(false) : setAsking(true))}
        title={data.paused ? 'Resume all' : 'Pause all'}
        className="max-md:size-10 max-md:px-0"
      >
        {data.paused ? <Play data-icon="inline-start" /> : <Pause data-icon="inline-start" />}
        <span className="max-md:sr-only">{data.paused ? 'Resume all' : 'Pause all'}</span>
      </Button>
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Pause all routines?</AlertDialogTitle>
            <AlertDialogDescription>
              Nothing runs on its own until you resume. You can still run one by hand.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep them on</AlertDialogCancel>
            <AlertDialogAction onClick={() => toggle.mutate(true)}>Pause all</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
