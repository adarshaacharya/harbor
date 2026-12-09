import type { CatalogSyncRun } from '@harbor/shared'
import { useQuery } from '@tanstack/react-query'
import { format, formatDistanceStrict, formatDistanceToNowStrict } from 'date-fns'
import { ChevronRight, TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Spinner } from '@/components/ui/spinner'
import { catalogRunsQuery } from '@/lib/api'
import { cn } from '@/lib/utils'
import { SettingsBox } from '../components/content-section'

export function runSummary(r: CatalogSyncRun) {
  if (r.status === 'running') return 'Syncing…'
  if (r.status === 'failed') return 'Failed'
  const c = r.counts
  const parts = [
    c.added && `${c.added} added`,
    c.updated && `${c.updated} updated`,
    c.hidden && `${c.hidden} hidden`,
  ].filter(Boolean)
  return parts.length ? parts.join(' · ') : 'No changes'
}

const STATUS = {
  ok: { dot: 'bg-success', word: 'Synced' },
  failed: { dot: 'bg-destructive', word: 'Failed' },
  running: { dot: 'bg-faint-foreground', word: 'Syncing' },
} as const

/** Every sync of the products source, newest first: one quiet line each, details on the side. */
export function Runs({ syncing }: { syncing: boolean }) {
  const { data: runs = [] } = useQuery({ ...catalogRunsQuery, refetchInterval: syncing ? 2000 : false })
  const [open, setOpen] = useState<CatalogSyncRun | null>(null)
  return (
    <section className="flex flex-col gap-2.5">
      <h3 className="text-[13px] font-semibold text-foreground">Sync history</h3>
      {runs.length === 0 ? (
        <p className="text-muted-foreground">The first sync starts in a moment.</p>
      ) : (
        <SettingsBox className="divide-y overflow-hidden">
          {runs.map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => setOpen(r)}
              className="group flex w-full items-center gap-3 px-4 py-2.5 text-start hover:bg-accent/50"
            >
              {r.status === 'running' ? (
                <Spinner className="size-3 shrink-0" />
              ) : (
                <span className={cn('size-1.5 shrink-0 rounded-full', STATUS[r.status].dot)} />
              )}
              <span
                className={cn('min-w-0 flex-1 truncate text-foreground', r.status === 'failed' && 'text-destructive')}
              >
                {runSummary(r)}
              </span>
              {r.problems.length > 0 && (
                <span className="shrink-0 rounded-full bg-muted px-1.5 py-px text-[11px] text-muted-foreground tabular-nums">
                  {r.problems.length} {r.problems.length === 1 ? 'note' : 'notes'}
                </span>
              )}
              <span
                className="w-24 shrink-0 text-end text-xs text-muted-foreground tabular-nums"
                title={format(new Date(r.startedAt), 'd MMM yyyy, HH:mm:ss')}
              >
                {formatDistanceToNowStrict(new Date(r.startedAt), { addSuffix: true })}
              </span>
              <ChevronRight className="size-3.5 shrink-0 text-faint-foreground group-hover:text-muted-foreground" />
            </button>
          ))}
        </SettingsBox>
      )}
      <Sheet open={open !== null} onOpenChange={(next) => !next && setOpen(null)}>
        <SheetContent className="w-full gap-0 text-[13px] sm:max-w-md">
          {open && <RunDetails run={open} />}
        </SheetContent>
      </Sheet>
    </section>
  )
}

function RunDetails({ run: r }: { run: CatalogSyncRun }) {
  const counts = [
    ['Added', r.counts.added],
    ['Updated', r.counts.updated],
    ['Unchanged', r.counts.unchanged],
    ['Hidden', r.counts.hidden],
    ['Photos', r.counts.photos],
  ] as const
  return (
    <>
      <SheetHeader className="border-b">
        <SheetTitle className="flex items-center gap-2">
          <span className={cn('size-2 rounded-full', STATUS[r.status].dot)} />
          {STATUS[r.status].word}
        </SheetTitle>
        <SheetDescription>
          {format(new Date(r.startedAt), 'd MMM yyyy, HH:mm')} · {r.trigger === 'manual' ? 'Sync now' : 'Automatic'}
          {r.finishedAt && ` · took ${formatDistanceStrict(new Date(r.finishedAt), new Date(r.startedAt))}`}
        </SheetDescription>
      </SheetHeader>
      <div className="flex flex-col gap-6 overflow-y-auto p-4">
        {r.error && (
          <div className="flex gap-2 rounded-[10px] bg-destructive/8 px-3 py-2.5 text-destructive">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" />
            <span className="text-pretty">{r.error}</span>
          </div>
        )}
        <dl className="grid grid-cols-5 divide-x rounded-[10px] border">
          {counts.map(([label, n]) => (
            <div key={label} className="flex flex-col gap-0.5 px-2 py-2.5 text-center">
              <dt className="text-[11px] text-muted-foreground">{label}</dt>
              <dd className={cn('text-base font-semibold tabular-nums', n === 0 && 'text-faint-foreground')}>{n}</dd>
            </div>
          ))}
        </dl>
        <section className="flex flex-col gap-2">
          <h4 className="text-xs font-medium text-muted-foreground">Notes</h4>
          {r.problems.length === 0 ? (
            <p className="text-muted-foreground">Nothing to note.</p>
          ) : (
            <ul className="flex flex-col divide-y rounded-[10px] border">
              {r.problems.map((p) => (
                <li key={p} className="px-3 py-2 text-pretty text-foreground">
                  {p}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  )
}
