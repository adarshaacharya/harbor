import { useQuery } from '@tanstack/react-query'
import { useNavigate, useSearch } from '@tanstack/react-router'
import { Plus, SlidersHorizontal } from 'lucide-react'
import { useState } from 'react'
import { PageHeader } from '@/components/layout/page-header'
import { Button } from '@/components/ui/button'
import { GoalRulesDialog, GoalStats, Goals } from '@/features/goals'
import { GoalSheet } from '@/features/goals/goal-sheet'
import { RoutineDialog, type RoutineDraft, RoutineList, TemplateGallery } from '@/features/routines'
import { useAbility } from '@/hooks/use-ability'
import { goalStatsQuery, routinesQuery } from '@/lib/api'
import { cn } from '@/lib/utils'

type Tab = 'routines' | 'templates' | 'goals'

/** Autopilot: the jobs the AI does by itself (routines, and ready-made ones to add) and its follow-ups with customers. */
export function Autopilot() {
  const search = useSearch({ from: '/_authenticated/autopilot/' })
  const navigate = useNavigate()
  const tab = search.tab ?? 'routines'
  const canEdit = useAbility().can('update', 'Workspace')
  const { data: routines } = useQuery(routinesQuery)
  const { data: stats } = useQuery(goalStatsQuery)
  const [draft, setDraft] = useState<RoutineDraft | null>(null)
  const [rulesOpen, setRulesOpen] = useState(false)

  const show = (next: Tab, routine?: string) =>
    navigate({ to: '/autopilot', search: { tab: next === 'routines' ? undefined : next, routine }, replace: true })
  const tabs: { value: Tab; label: string; count?: number }[] = [
    { value: 'routines', label: 'Routines', count: routines?.length },
    { value: 'templates', label: 'Templates' },
    { value: 'goals', label: 'Goals', count: stats?.active },
  ]

  return (
    <div className="@container/autopilot flex min-h-0 flex-1 flex-col overflow-y-auto text-[13px]">
      <PageHeader
        title="Autopilot"
        description="Jobs the AI does by itself, and the customers it follows up with."
        actions={
          tab === 'goals' ? (
            <Button size="sm" variant="outline" onClick={() => setRulesOpen(true)}>
              <SlidersHorizontal data-icon="inline-start" />
              Goal rules
            </Button>
          ) : (
            canEdit && (
              <Button size="sm" onClick={() => setDraft({})}>
                <Plus data-icon="inline-start" />
                New routine
              </Button>
            )
          )
        }
      />
      <div
        role="tablist"
        aria-label="Autopilot"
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
        {tab === 'routines' && (
          <RoutineList
            openId={search.routine ?? null}
            onOpen={(id) => show('routines', id ?? undefined)}
            onEdit={(routine) => setDraft({ routine })}
            onBrowse={() => show('templates')}
          />
        )}
        {tab === 'templates' && (
          <TemplateGallery
            onCustomize={(template) => setDraft({ template })}
            onOpenAdded={(key) => show('routines', routines?.find((r) => r.templateKey === key)?.id)}
          />
        )}
        {tab === 'goals' && (
          <>
            <GoalStats />
            <Goals onOpen={(goal) => navigate({ to: '/autopilot', search: (prev) => ({ ...prev, goal }) })} />
          </>
        )}
      </div>
      <RoutineDialog draft={draft} onClose={() => setDraft(null)} />
      <GoalRulesDialog open={rulesOpen} onOpenChange={setRulesOpen} />
      <GoalSheet
        goalId={search.goal ?? null}
        onClose={() => navigate({ to: '/autopilot', search: (prev) => ({ ...prev, goal: undefined }) })}
      />
    </div>
  )
}
