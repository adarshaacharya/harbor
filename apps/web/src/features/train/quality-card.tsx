import { chatIssueLabel } from '@omni/shared'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Flag } from 'lucide-react'
import { qualitySummaryQuery } from '@/lib/api'

/** The last 7 days of quality checks: how many chats were checked, what went wrong most, and what's left to look at. */
export function QualityCard() {
  const { data } = useQuery(qualitySummaryQuery)
  if (!data?.checked) return null
  return (
    <div className="flex flex-col gap-2 rounded-xl border p-4 text-[13px]">
      <div className="flex items-baseline gap-2">
        <h3 className="font-semibold text-foreground">This week</h3>
        <span className="text-muted-foreground">
          {data.checked} {data.checked === 1 ? 'chat' : 'chats'} checked ·{' '}
          {data.flagged ? `${data.flagged} went wrong` : 'all went well'}
        </span>
        {data.open > 0 && (
          <Link
            to="/inbox"
            search={{ review: 'needs-look', status: 'all' }}
            className="ms-auto flex items-center gap-1 font-medium text-warning-foreground hover:underline"
          >
            <Flag className="size-3.5 text-warning" />
            {data.open} to check
          </Link>
        )}
      </div>
      {data.topIssues.length > 0 && (
        <p className="text-muted-foreground">
          Most often: {data.topIssues.map((i) => `${chatIssueLabel[i.kind]} (${i.count})`).join(', ')}
        </p>
      )}
    </div>
  )
}
