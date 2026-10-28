import { useQuery } from '@tanstack/react-query'
import { useNavigate, useSearch } from '@tanstack/react-router'
import { Plus } from 'lucide-react'
import { useState } from 'react'
import { PageHeader } from '@/components/layout/page-header'
import { Button } from '@/components/ui/button'
import { GoalSheet } from '@/features/goals/goal-sheet'
import { RoutineDialog, type RoutineDraft, RoutineList, TemplateGallery } from '@/features/routines'
import { useAbility } from '@/hooks/use-ability'
import { routinesQuery } from '@/lib/api'
import { cn } from '@/lib/utils'

type Tab = 'routines' | 'templates'

/**
 * Autopilot: routines, the jobs the AI does by itself (reports for the owner, or messaging customers until something
 * is settled), and ready-made ones to install.
 */
export function Autopilot() {
  const search = useSearch({ from: '/_authenticated/autopilot/' })
  const navigate = useNavigate()
  const tab = search.tab ?? 'routines'
  const canEdit = useAbility().can('update', 'Workspace')
  const { data: routines } = useQuery(routinesQuery)
  const [draft, setDraft] = useState<RoutineDraft | null>(null)

  const show = (next: Tab, routine?: string) =>
    navigate({ to: '/autopilot', search: { tab: next === 'routines' ? undefined : next, routine }, replace: true })
  const tabs: { value: Tab; label: string; count?: number }[] = [
    { value: 'routines', label: 'Routines', count: routines?.length },
    { value: 'templates', label: 'Templates' },
  ]

  return (
    <div className="@container/autopilot flex min-h-0 flex-1 flex-col overflow-y-auto text-[13px]">
      <PageHeader
        title="Autopilot"
        description="Jobs the AI does by itself: checks on the shop for you, and messages to customers."
        actions={
          canEdit && (
            <Button size="sm" onClick={() => setDraft({})}>
              <Plus data-icon="inline-start" />
              New routine
            </Button>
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
            onOpenGoal={(goal) => navigate({ to: '/autopilot', search: (prev) => ({ ...prev, goal }) })}
          />
        )}
        {tab === 'templates' && (
          <TemplateGallery
            onCustomize={(template) => setDraft({ template })}
            onOpenAdded={(key) => show('routines', routines?.find((r) => r.templateKey === key)?.id)}
          />
        )}
      </div>
      <RoutineDialog draft={draft} onClose={() => setDraft(null)} />
      <GoalSheet
        goalId={search.goal ?? null}
        onClose={() => navigate({ to: '/autopilot', search: (prev) => ({ ...prev, goal: undefined }) })}
      />
    </div>
  )
}
