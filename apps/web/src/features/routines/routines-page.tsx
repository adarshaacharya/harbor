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
import { routinesQuery, routinesStateQuery, routineUpdatesUnreadQuery, setRoutinesPaused } from '@/lib/api'
import { cn } from '@/lib/utils'
import { RoutineList, TemplateGallery } from '.'
import { RoutineUpdates } from './updates'

type Tab = 'updates' | 'routines' | 'templates'

/**
 * Routines: what they reported (Updates, every run in one list), the jobs the AI does by itself (reports for the
 * owner, or messaging customers until something is settled), and ready-made ones to install.
 */
export function RoutinesPage() {
  const search = useSearch({ from: '/_authenticated/routines/' })
  const navigate = useNavigate()
  const tab = search.tab ?? 'updates'
  const canEdit = useAbility().can('update', 'Workspace')
  const { data: routines } = useQuery(routinesQuery)
  const { data: updates } = useQuery(routineUpdatesUnreadQuery)

  const show = (next: Tab) =>
    navigate({ to: '/routines', search: { tab: next === 'updates' ? undefined : next }, replace: true })
  const tabs: { value: Tab; label: string; count?: number }[] = [
    { value: 'updates', label: 'Updates', count: updates?.unread },
    { value: 'routines', label: 'Yours', count: routines?.length },
    { value: 'templates', label: 'Templates' },
  ]

  return (
    <div className="@container/routines flex min-h-0 flex-1 flex-col overflow-y-auto text-[13px]">
      <PageHeader
        title="Routines"
        description="Jobs your agents do at set times. Reacting to events is on each agent’s Triggers."
        actions={
          canEdit && (
            <>
              <PauseAll />
              <Button size="sm" onClick={() => navigate({ to: '/routines/new' })}>
                <Plus data-icon="inline-start" />
                New routine
              </Button>
            </>
          )
        }
      />
      <div
        role="tablist"
        aria-label="Routines"
        className="no-scrollbar flex shrink-0 gap-5 overflow-x-auto border-b px-4 md:px-7"
      >
        {tabs.map((t) => {
          const active = t.value === tab
          return (
            <button
              key={t.value}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => show(t.value)}
              className={cn(
                '-mb-px flex h-10 shrink-0 items-center gap-1.5 border-b-2 font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                active
                  ? 'border-foreground text-foreground'
                  : 'border-transparent text-muted-foreground hover:text-foreground',
              )}
            >
              {t.label}
              {Boolean(t.count) && <span className="text-xs text-faint-foreground tabular-nums">{t.count}</span>}
            </button>
          )
        })}
      </div>
      <div className="flex flex-col gap-5 px-4 pt-5 pb-10 md:px-7">
        {tab === 'updates' && <RoutineUpdates onBrowse={() => show('routines')} />}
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
      >
        {data.paused ? <Play data-icon="inline-start" /> : <Pause data-icon="inline-start" />}
        {data.paused ? 'Resume all' : 'Pause all'}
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
