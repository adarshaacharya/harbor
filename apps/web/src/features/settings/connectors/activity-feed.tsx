import type { CatalogEvent } from '@harbor/shared'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { format, formatDistanceToNowStrict, isToday, isYesterday } from 'date-fns'
import { Package, Plug, RefreshCw, ShoppingBag, TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { catalogActivityPages, catalogActivityQuery, catalogRunsQuery } from '@/lib/api'
import { cn } from '@/lib/utils'

const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'product', label: 'Products' },
  { key: 'order', label: 'Orders' },
  { key: 'problems', label: 'Problems' },
] as const

const ICONS = { sync: RefreshCw, product: Package, order: ShoppingBag, connection: Plug } as const

type Folded = CatalogEvent & { times?: number }

const titleOf = (e: Folded) =>
  !e.times
    ? e.title
    : e.title.startsWith('Synced · ')
      ? e.title.replace('Synced · ', `Synced ${e.times} times · `)
      : `${e.title} · ${e.times} times`

/** Repeats in a row (the same sync result, say) read as one line: "Synced 14 times · no changes". */
function fold(events: CatalogEvent[]): Folded[] {
  const out: Folded[] = []
  for (const e of events) {
    const last = out.at(-1)
    if (last && last.kind === e.kind && last.title === e.title && e.changes.length === 0 && last.changes.length === 0) {
      last.times = (last.times ?? 1) + 1
      continue
    }
    out.push({ ...e })
  }
  return out
}

/** How many changes show under an event before "and N more". */
const PEEK = 3

const dayLabel = (at: Date) => (isToday(at) ? 'Today' : isYesterday(at) ? 'Yesterday' : format(at, 'd MMM yyyy'))

/**
 * Everything the products source did, newest first: syncs and what they changed, store updates, orders sent,
 * connection changes and failures. Click one for all of it.
 */
export function ActivityFeed({ syncing, action }: { syncing: boolean; action?: React.ReactNode }) {
  const [filter, setFilter] = useState<(typeof FILTERS)[number]['key']>('all')
  const { data, isPending, fetchNextPage, hasNextPage, isFetchingNextPage } = useInfiniteQuery({
    ...catalogActivityPages(filter),
    refetchInterval: syncing ? 2000 : 30_000,
  })
  const [open, setOpen] = useState<CatalogEvent | null>(null)
  const events = fold(data?.pages.flatMap((p) => p.events) ?? [])
  const days = new Map<string, Folded[]>()
  for (const e of events) {
    const day = dayLabel(new Date(e.createdAt))
    days.set(day, [...(days.get(day) ?? []), e])
  }

  return (
    <section className="flex min-h-0 flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-[13px] font-semibold text-foreground">Activity</h3>
        {action}
      </div>
      <div className="flex">
        <div className="flex rounded-lg bg-muted p-0.5 text-xs">
          {FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              aria-pressed={filter === f.key}
              onClick={() => setFilter(f.key)}
              className={cn(
                'rounded-md px-2 py-1 text-muted-foreground transition-colors hover:text-foreground',
                filter === f.key && 'bg-background text-foreground shadow-xs',
              )}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>
      {!isPending && events.length === 0 ? (
        <p className="rounded-[12px] border border-dashed px-4 py-8 text-center text-muted-foreground">
          {filter === 'problems' ? 'No problems.' : 'Nothing yet. It shows up here as it happens.'}
        </p>
      ) : (
        // A fixed-height panel that scrolls inside itself, so the page doesn't grow with the history.
        <div className="-me-2 flex max-h-[calc(100dvh-15rem)] min-h-40 flex-col gap-5 overflow-y-auto pe-2">
          {[...days].map(([day, list]) => (
            <div key={day} className="flex flex-col">
              <span className="pb-2 text-[11px] font-medium tracking-wide text-faint-foreground uppercase">{day}</span>
              <ol className="relative flex flex-col">
                {list.map((e, i) => (
                  <EventRow key={e.id} event={e} last={i === list.length - 1} onOpen={() => setOpen(e)} />
                ))}
              </ol>
            </div>
          ))}
          {hasNextPage && (
            <button
              type="button"
              disabled={isFetchingNextPage}
              onClick={() => void fetchNextPage()}
              className="mb-2 self-center rounded-md px-3 py-1.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              {isFetchingNextPage ? 'Loading…' : 'Show older'}
            </button>
          )}
        </div>
      )}
      <Sheet open={open !== null} onOpenChange={(next) => !next && setOpen(null)}>
        <SheetContent className="w-full gap-0 text-[13px] sm:max-w-md">
          {open && <EventDetails event={open} />}
        </SheetContent>
      </Sheet>
    </section>
  )
}

function EventRow({ event: e, last, onOpen }: { event: Folded; last: boolean; onOpen: () => void }) {
  const failed = e.level === 'error'
  const Icon = failed ? TriangleAlert : ICONS[e.kind]
  const more = e.changes.length - PEEK
  return (
    <li className="relative flex gap-3">
      {!last && <span className="absolute start-[13px] top-7 bottom-0 w-px bg-border" />}
      <span
        className={cn(
          'relative z-10 mt-0.5 flex size-[27px] shrink-0 items-center justify-center rounded-full border bg-background [&_svg]:size-3.5',
          failed ? 'border-destructive/30 text-destructive' : 'text-muted-foreground',
        )}
      >
        <Icon />
      </span>
      <button
        type="button"
        onClick={onOpen}
        className="-mx-2 mb-1 flex min-w-0 flex-1 flex-col gap-0.5 rounded-lg px-2 pt-1 pb-2.5 text-start hover:bg-accent/50"
      >
        <span className="flex items-baseline gap-2">
          <span className={cn('min-w-0 flex-1 truncate font-medium text-foreground', failed && 'text-destructive')}>
            {titleOf(e)}
          </span>
          <span
            className="shrink-0 text-[11px] text-faint-foreground tabular-nums"
            title={format(new Date(e.createdAt), 'd MMM yyyy, HH:mm:ss')}
          >
            {formatDistanceToNowStrict(new Date(e.createdAt), { addSuffix: true })}
          </span>
        </span>
        {e.detail && <span className="line-clamp-2 text-xs text-muted-foreground">{e.detail}</span>}
        {e.changes.length > 0 && (
          <span className="mt-1 flex flex-col gap-0.5 text-xs text-muted-foreground">
            {e.changes.slice(0, PEEK).map((c) => (
              <span key={c} className="truncate">
                {c}
              </span>
            ))}
            {more > 0 && <span className="text-faint-foreground">and {more} more</span>}
          </span>
        )}
      </button>
    </li>
  )
}

function EventDetails({ event: e }: { event: CatalogEvent }) {
  const { data: runs = [] } = useQuery({ ...catalogRunsQuery, enabled: Boolean(e.runId) })
  const run = runs.find((r) => r.id === e.runId)
  const counts = run
    ? ([
        ['Added', run.counts.added],
        ['Updated', run.counts.updated],
        ['Unchanged', run.counts.unchanged],
        ['Hidden', run.counts.hidden],
        ['Photos', run.counts.photos],
      ] as const)
    : null
  return (
    <>
      <SheetHeader className="border-b">
        <SheetTitle className={cn(e.level === 'error' && 'text-destructive')}>{e.title}</SheetTitle>
        <SheetDescription>
          {format(new Date(e.createdAt), 'd MMM yyyy, HH:mm')}
          {run && ` · ${run.trigger === 'manual' ? 'Sync now' : 'Automatic'}`}
        </SheetDescription>
      </SheetHeader>
      <div className="flex flex-col gap-6 overflow-y-auto p-4">
        {e.detail && (
          <p className={cn('text-pretty', e.level === 'error' ? 'text-destructive' : 'text-muted-foreground')}>
            {e.detail}
          </p>
        )}
        {counts && (
          <dl className="grid grid-cols-5 divide-x rounded-[10px] border">
            {counts.map(([label, n]) => (
              <div key={label} className="flex flex-col gap-0.5 px-2 py-2.5 text-center">
                <dt className="text-[11px] text-muted-foreground">{label}</dt>
                <dd className={cn('text-base font-semibold tabular-nums', n === 0 && 'text-faint-foreground')}>{n}</dd>
              </div>
            ))}
          </dl>
        )}
        {e.changes.length > 0 && (
          <section className="flex flex-col gap-2">
            <h4 className="text-xs font-medium text-muted-foreground">Changes · {e.changes.length}</h4>
            <ul className="flex flex-col divide-y rounded-[10px] border">
              {e.changes.map((c) => (
                <li key={c} className="px-3 py-2 text-foreground">
                  {c}
                </li>
              ))}
            </ul>
          </section>
        )}
        {run && run.problems.length > 0 && (
          <section className="flex flex-col gap-2">
            <h4 className="text-xs font-medium text-muted-foreground">Left out · {run.problems.length}</h4>
            <ul className="flex flex-col divide-y rounded-[10px] border">
              {run.problems.map((p) => (
                <li key={p} className="px-3 py-2 text-pretty text-muted-foreground">
                  {p}
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </>
  )
}

/** The source at a glance: products, orders it handled, the currency its prices are in. */
export function SourceStats({ products }: { products: number }) {
  const { data } = useQuery(catalogActivityQuery('all'))
  const stats = [
    ['Products', String(products)],
    ['Orders handled', data ? String(data.orders) : '–'],
    ['Prices in', data?.currency ?? '–'],
  ] as const
  return (
    <dl className="grid grid-cols-3 divide-x rounded-[12px] border">
      {stats.map(([label, value]) => (
        <div key={label} className="flex flex-col gap-1 px-4 py-3">
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className="text-xl font-semibold tracking-tight text-foreground tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  )
}
