import { useQuery } from '@tanstack/react-query'
import { getRouteApi, Link, useNavigate } from '@tanstack/react-router'
import { PageHeader } from '@/components/layout/page-header'
import { qualitySummaryQuery, testChatsQuery } from '@/lib/api'
import { cn } from '@/lib/utils'
import { ChatsTab } from './chats'
import type { ReviewTab } from './meta'
import { ResultsTab } from './results'
import { SearchTab } from './search'
import { TestsTab } from './tests'

const route = getRouteApi('/_authenticated/review/')

/**
 * Review: how the AI is doing and what to fix, in one place (Intercom's Train → Test → Analyze). Chats checked and
 * flagged, the tests it must pass, how it finds products, and what it did on its own.
 */
export function ReviewPage() {
  const { tab = 'chats', days = 7 } = route.useSearch()
  const navigate = useNavigate()
  const { data: quality } = useQuery(qualitySummaryQuery)
  const { data: tests = [] } = useQuery(testChatsQuery)
  const failing = tests.filter((t) => t.last && !t.last.passed).length
  const tabs: { id: ReviewTab; label: string; count?: number }[] = [
    { id: 'chats', label: 'Chats', count: quality?.open },
    { id: 'tests', label: 'Practice', count: failing },
    { id: 'search', label: 'Product search' },
    { id: 'results', label: 'Results' },
  ]
  return (
    <div className="@container/reports flex min-h-0 flex-1 flex-col overflow-y-auto text-[13px]">
      <PageHeader
        title="Review"
        description="How the AI is doing, and what to fix."
        actions={
          tab === 'chats' && (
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
            search={t.id === 'chats' ? {} : { tab: t.id }}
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
      {tab === 'chats' && <ChatsTab days={days} />}
      {tab === 'tests' && <TestsTab />}
      {tab === 'search' && <SearchTab />}
      {tab === 'results' && (
        <div className="pt-4 pb-8">
          <ResultsTab />
        </div>
      )}
    </div>
  )
}
