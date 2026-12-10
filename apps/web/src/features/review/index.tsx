import { getRouteApi, Link, useNavigate } from '@tanstack/react-router'
import { PageHeader } from '@/components/layout/page-header'
import { cn } from '@/lib/utils'
import { ToFixTab, useToFix } from './fixes'
import { OLD_REVIEW_TABS, type ReviewTab } from './meta'
import { ResultsTab } from './results'
import { TestsTab } from './tests'

const route = getRouteApi('/_authenticated/review/')

/**
 * Review: is the AI doing well, and what to fix (Intercom's Train → Test → Analyze). To fix is one list of what waits
 * on the owner; Tests are what the AI must pass; Results are the numbers.
 */
export function ReviewPage() {
  const search = route.useSearch()
  // Old tabs are redirected by the route; this only narrows the type.
  const tab: ReviewTab =
    search.tab === 'chats' || search.tab === 'search' ? OLD_REVIEW_TABS[search.tab] : (search.tab ?? 'fix')
  const days = search.days ?? 7
  const navigate = useNavigate()
  const { items } = useToFix()
  const tabs: { id: ReviewTab; label: string; count?: number }[] = [
    { id: 'fix', label: 'To fix', count: items.length },
    { id: 'tests', label: 'Tests' },
    { id: 'results', label: 'Results' },
  ]
  return (
    <div className="@container/reports flex min-h-0 flex-1 flex-col overflow-y-auto text-[13px]">
      <PageHeader
        title="Review"
        actions={
          tab === 'results' && (
            <fieldset className="flex rounded-md border-0 bg-muted p-0.5" aria-label="Period">
              {([7, 30] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  aria-pressed={days === d}
                  onClick={() =>
                    void navigate({ to: '/review', search: (s) => ({ ...s, days: d === 7 ? undefined : d }) })
                  }
                  className={cn(
                    'rounded-[5px] px-2.5 py-0.5 text-xs font-medium transition-colors',
                    days === d ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground',
                  )}
                >
                  {d} days
                </button>
              ))}
            </fieldset>
          )
        }
      />
      <nav aria-label="Review" className="flex shrink-0 gap-5 border-b px-4 md:px-6">
        {tabs.map((t) => (
          <Link
            key={t.id}
            to="/review"
            search={t.id === 'fix' ? {} : t.id === 'results' ? { tab: t.id, days: search.days } : { tab: t.id }}
            aria-current={tab === t.id ? 'page' : undefined}
            className={cn(
              '-mb-px flex items-center gap-1.5 border-b-2 py-2.5 font-medium transition-colors',
              tab === t.id
                ? 'border-foreground text-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
          >
            {t.label}
            {!!t.count && <span className="text-xs font-normal text-muted-foreground tabular-nums">{t.count}</span>}
          </Link>
        ))}
      </nav>
      {tab === 'fix' && <ToFixTab />}
      {tab === 'tests' && <TestsTab />}
      {tab === 'results' && <ResultsTab days={days} />}
    </div>
  )
}
