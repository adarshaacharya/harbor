import type { SystemCheck } from '@harbor/shared'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { formatDistanceToNow } from 'date-fns'
import { RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { systemQuery } from '@/lib/api'
import { cn } from '@/lib/utils'
import { ContentSection, SettingsBox } from '../components/content-section'

const DOT: Record<SystemCheck['status'], string> = {
  ok: 'bg-success',
  warn: 'bg-warning',
  error: 'bg-destructive',
  off: 'bg-faint-foreground/40',
}

/** Whether each part of the install works, and what to do when it doesn't. */
export function SettingsSystem() {
  const queryClient = useQueryClient()
  const { data, isFetching, error } = useQuery(systemQuery)

  return (
    <ContentSection
      title="System"
      desc="Checks that each part of the app works, and what to do when one doesn’t."
      action={
        <Button
          variant="outline"
          onClick={() => void queryClient.invalidateQueries({ queryKey: systemQuery.queryKey })}
          disabled={isFetching}
          className="max-md:h-10"
        >
          <RefreshCw data-icon="inline-start" className={cn(isFetching && 'animate-spin')} />
          Check again
        </Button>
      }
    >
      {error && <p className="text-destructive">Could not check: {error.message}</p>}
      {!data ? (
        <Skeleton className="h-60 rounded-xl" />
      ) : (
        <>
          <SettingsBox>
            {data.checks.map((c, i) => (
              <div key={c.id} className={cn('flex items-start gap-3 px-4 py-3', i > 0 && 'border-t')}>
                <span className={cn('mt-1.5 size-2 shrink-0 rounded-full', DOT[c.status])} />
                <span className="w-28 shrink-0 font-medium text-foreground">{c.label}</span>
                <span
                  className={cn('min-w-0 flex-1', c.status === 'error' ? 'text-destructive' : 'text-muted-foreground')}
                >
                  {c.detail}
                </span>
              </div>
            ))}
          </SettingsBox>
          <p className="text-xs text-faint-foreground">
            Checked {formatDistanceToNow(new Date(data.checkedAt), { addSuffix: true })}
          </p>
        </>
      )}
    </ContentSection>
  )
}
