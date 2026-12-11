import { AI_DAY_RANGES } from '@harbor/shared'
import { type QueryClient, useQuery } from '@tanstack/react-query'
import { getRouteApi, useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { TargetsCard } from '@/features/targets'
import { aiDayQuery, needsQuery, todayQuery } from '@/lib/api'
import { prefetch } from '@/lib/prefetch'
import { cn } from '@/lib/utils'
import { Activity, Live, type Opened, useWide } from './day'
import { FinishSetup } from './finish-setup'
import { BookingsToday, Customers } from './insights'
import { Needs } from './needs'
import { AskBox, Greeting, Numbers } from './numbers'
import { RunBody } from './run'
import { StoryBody } from './story'

const route = getRouteApi('/_authenticated/home/')
const tz = Intl.DateTimeFormat().resolvedOptions().timeZone

/**
 * Home (after Linear's Inbox, Stripe's and Shopify's Home): a greeting and a box to ask the Assistant, three numbers
 * that open their pages, what needs you with same-kind asks folded into one row, then a few highlights with the full
 * log a click away. Beside it, today's bookings and what customers wanted; a chat or routine run picked from the
 * highlights opens there instead (a sheet on phones).
 */
/** The week by default: a single day is often empty for a small shop. */
const daysShown = (picked: 0 | 1 | 30 | undefined) => picked ?? 7

/** What Home shows first, for its route loader. */
export const preloadHome = (queryClient: QueryClient, picked: 0 | 1 | 30 | undefined) =>
  prefetch(queryClient, aiDayQuery(daysShown(picked), tz), needsQuery, todayQuery)

export function HomePage() {
  const { days: picked } = route.useSearch()
  const navigate = useNavigate()
  const wide = useWide()
  const days = daysShown(picked)
  const day = useQuery(aiDayQuery(days, tz))
  const needs = useQuery(needsQuery)
  const shop = useQuery(todayQuery)
  const [opened, setOpened] = useState<Opened | null>(null)
  const panel = (o: Opened, onClose: () => void) =>
    o.kind === 'chat' ? (
      <StoryBody key={o.id} conversationId={o.id} days={days} tz={tz} onClose={onClose} />
    ) : (
      <RunBody key={o.id} runId={o.id} onClose={onClose} />
    )
  const s = shop.data
  const insights =
    s && (s.demand.asked > 0 || s.demand.notFound.length > 0 || !!s.themes?.items.length || s.bookings.length > 0)

  return (
    <div className="flex min-h-0 flex-1 text-[13px]">
      <div className="flex min-w-0 flex-1 flex-col overflow-y-auto">
        <header className="flex h-12 shrink-0 items-center gap-3 border-b px-4 md:px-6">
          <h1 className="flex-1 text-[15px] font-semibold tracking-[-0.01em] text-foreground">Home</h1>
          {day.data && <Live live={day.data.live} />}
          <fieldset aria-label="Period" className="flex rounded-lg bg-muted p-0.5 text-xs">
            {AI_DAY_RANGES.map((d) => (
              <button
                key={d}
                type="button"
                aria-pressed={days === d}
                onClick={() => {
                  setOpened(null)
                  void navigate({ to: '/home', search: d === 7 ? {} : { days: d as 0 | 1 | 30 } })
                }}
                className={cn(
                  'rounded-md px-2.5 py-1 text-muted-foreground hover:text-foreground',
                  days === d && 'bg-background text-foreground shadow-xs',
                )}
              >
                {d === 1 ? 'Today' : d === 0 ? 'Yesterday' : `${d} days`}
              </button>
            ))}
          </fieldset>
        </header>

        {day.isPending || !day.data ? (
          <div className="flex flex-col gap-4 px-4 py-5 md:px-6">
            <Skeleton className="h-7 w-2/3 rounded-md" />
            <Skeleton className="h-20 rounded-xl" />
            <Skeleton className="h-60 rounded-xl" />
          </div>
        ) : (
          <div className="flex flex-col gap-6 px-4 pt-5 pb-10 md:px-6">
            <section aria-label="In short" className="flex flex-col gap-3">
              <Greeting />
              <AskBox />
              <Numbers day={day.data} />
            </section>
            <FinishSetup />
            {needs.data && <Needs items={needs.data} />}
            {s && <TargetsCard targets={s.targets} />}
            <Activity day={day.data} days={days} opened={opened} onOpen={setOpened} />
            {!wide && s && insights && (
              <>
                <BookingsToday items={s.bookings} />
                <Customers demand={s.demand} themes={s.themes} />
              </>
            )}
          </div>
        )}
      </div>

      {wide && (opened || insights) && (
        <aside className="flex w-95 shrink-0 flex-col overflow-y-auto border-s">
          {opened ? (
            panel(opened, () => setOpened(null))
          ) : s ? (
            <div className="flex flex-col gap-6 px-4 pt-5 pb-10">
              <BookingsToday items={s.bookings} />
              <Customers demand={s.demand} themes={s.themes} />
            </div>
          ) : null}
        </aside>
      )}
      <Sheet open={!wide && opened !== null} onOpenChange={(o) => !o && setOpened(null)}>
        <SheetContent className="w-full gap-0 p-0 text-[13px] sm:max-w-md [&>button:last-child]:hidden">
          <SheetTitle className="sr-only">{opened?.kind === 'run' ? 'Routine run' : 'Chat story'}</SheetTitle>
          {!wide && opened && panel(opened, () => setOpened(null))}
        </SheetContent>
      </Sheet>
    </div>
  )
}
