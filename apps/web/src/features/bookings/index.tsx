import type { BookingItem } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { addDays, addWeeks, format, isSameDay, isSameMonth, isToday, startOfDay, startOfWeek, subDays } from 'date-fns'
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import type { Stat } from '@/components/data/stat-strip'
import { StatStrip } from '@/components/data/stat-strip'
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
import { Button, buttonVariants } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useAbility } from '@/hooks/use-ability'
import { bookingServicesQuery, bookingsQuery, updateBooking, workspaceQuery } from '@/lib/api'
import { cn } from '@/lib/utils'
import { Agenda } from './agenda'
import { BookDialog } from './book-dialog'
import { BookingSheet } from './booking-sheet'
import { clock, dayAndClock, firstView, openSpan, saveView, type View, WEEK } from './parts'
import { TimeGrid } from './time-grid'

/** How far the list looks ahead, and how far ‹ › move it. */
const LIST_DAYS = 14

const VIEW_WORDS: Record<View, string> = { day: 'Day', week: 'Week', list: 'List' }
const UNIT: Record<View, string> = { day: 'day', week: 'week', list: '2 weeks' }

/** The days a view covers, from its anchor date. */
function windowOf(view: View, date: Date) {
  if (view === 'list') return { from: startOfDay(date), to: addDays(startOfDay(date), LIST_DAYS) }
  const from = startOfWeek(date, WEEK)
  return { from, to: addWeeks(from, 1) }
}

function rangeLabel(view: View, date: Date) {
  if (view === 'day') return format(date, 'EEE d MMM')
  const { from, to } = windowOf(view, date)
  const last = subDays(to, 1)
  return isSameMonth(from, last)
    ? `${format(from, 'd')} – ${format(last, 'd MMM')}`
    : `${format(from, 'd MMM')} – ${format(last, 'd MMM')}`
}

/**
 * Bookings: a calendar of the shop's appointments, made by the AI in chats or by the team. A day, a week or a list;
 * closed hours greyed, a red line at now, each service in its own colour and the AI's bookings marked. Click a free
 * time to book it, drag a booking to move it, open one to finish, cancel or see the customer.
 */
export function BookingsPage() {
  const canEdit = useAbility().can('update', 'Order')
  const queryClient = useQueryClient()
  const [view, setViewState] = useState<View>(firstView)
  const [date, setDate] = useState(() => startOfDay(new Date()))
  const [booking, setBooking] = useState<BookingItem | null>(null)
  const [adding, setAdding] = useState<{ at?: Date } | null>(null)
  const [moveAsk, setMoveAsk] = useState<{ booking: BookingItem; to: Date } | null>(null)

  const setView = (next: View) => {
    setViewState(next)
    saveView(next)
  }
  const { from, to } = windowOf(view, date)
  const range = bookingsQuery(from, to)
  const { data: items = [], isPending } = useQuery(range)
  const { data: shop } = useQuery(workspaceQuery)
  const { data: services } = useQuery(bookingServicesQuery)
  const open = (day: Date) => openSpan(day, shop)
  const week = Array.from({ length: 7 }, (_, i) => addDays(startOfWeek(date, WEEK), i))
  const shown = view === 'day' ? items.filter((b) => isSameDay(new Date(b.startsAt), date)) : items

  const shift = (n: number) =>
    setDate(view === 'day' ? addDays(date, n) : view === 'week' ? addWeeks(date, n) : addDays(date, n * LIST_DAYS))

  const move = useMutation({
    mutationFn: ({ booking: b, to: at }: { booking: BookingItem; to: Date }) =>
      updateBooking(b.id, { startsAt: at.toISOString() }),
    // Moves at once on the calendar; goes back if the time isn't free.
    onMutate: async ({ booking: b, to: at }) => {
      await queryClient.cancelQueries({ queryKey: range.queryKey })
      const before = queryClient.getQueryData(range.queryKey)
      const length = new Date(b.endsAt).getTime() - new Date(b.startsAt).getTime()
      queryClient.setQueryData(range.queryKey, (list) =>
        list?.map((x) =>
          x.id === b.id
            ? { ...x, startsAt: at.toISOString(), endsAt: new Date(at.getTime() + length).toISOString() }
            : x,
        ),
      )
      return { before }
    },
    onError: (err, _vars, context) => {
      if (context?.before) queryClient.setQueryData(range.queryKey, context.before)
      toast.error(err.message)
    },
    onSuccess: (_, { to: at }) => toast.success(`Moved to ${dayAndClock(at)}`),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['bookings'] }),
  })

  const noServices = services?.length === 0
  const label = rangeLabel(view, date)
  // In the header on wider screens; on phones in its own row, so the title keeps its room.
  const nav = (
    <div className="flex items-center">
      <Button
        size="icon-sm"
        variant="ghost"
        className="size-7"
        aria-label={`Previous ${UNIT[view]}`}
        onClick={() => shift(-1)}
      >
        <ChevronLeft />
      </Button>
      <Button size="sm" variant="outline" onClick={() => setDate(startOfDay(new Date()))}>
        Today
      </Button>
      <Button
        size="icon-sm"
        variant="ghost"
        className="size-7"
        aria-label={`Next ${UNIT[view]}`}
        onClick={() => shift(1)}
      >
        <ChevronRight />
      </Button>
    </div>
  )
  return (
    <div className="flex min-h-0 flex-1 flex-col text-[13px]">
      <PageHeader
        title="Bookings"
        actions={
          <>
            <span className="text-xs text-muted-foreground tabular-nums max-md:hidden">{label}</span>
            <div className="max-md:hidden">{nav}</div>
            <ViewSwitch view={view} onView={setView} />
            {canEdit && !noServices && (
              <Button size="sm" aria-label="Book" onClick={() => setAdding({})} className="max-sm:w-8 max-sm:px-0">
                <Plus data-icon="inline-start" />
                <span className="max-sm:hidden">Book</span>
              </Button>
            )}
          </>
        }
      />
      {noServices ? (
        <NoServices />
      ) : (
        <>
          <Stats
            onToday={() => {
              setView('day')
              setDate(startOfDay(new Date()))
            }}
            onWeek={() => {
              setView('week')
              setDate(startOfDay(new Date()))
            }}
          />
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 pt-3 pb-4 md:px-6">
            <div className="flex items-center justify-between md:hidden">
              <span className="text-xs text-muted-foreground tabular-nums">{label}</span>
              {nav}
            </div>
            {view === 'day' && <DayStrip days={week} date={date} bookings={items} onPick={setDate} />}
            {isPending ? (
              <Skeleton className="min-h-[420px] flex-1 rounded-lg" />
            ) : view === 'list' ? (
              shown.length ? (
                <Agenda bookings={shown} onOpen={setBooking} />
              ) : (
                <p className="py-10 text-center text-muted-foreground">
                  Nothing booked in these two weeks.{canEdit && ' Use Book to add one.'}
                </p>
              )
            ) : (
              <>
                {shown.length === 0 && (
                  <p className="-mb-1 text-xs text-muted-foreground">
                    Nothing booked {view === 'day' ? 'this day' : 'this week'}.
                    {canEdit && ' Pick a free time to book one.'}
                  </p>
                )}
                <div className="flex min-h-[420px] flex-1 flex-col">
                  <TimeGrid
                    key={`${view}-${from.toISOString()}`}
                    days={view === 'day' ? [date] : week}
                    bookings={shown}
                    open={open}
                    canEdit={canEdit}
                    showDays={view === 'week'}
                    onOpen={setBooking}
                    onBook={(at) => setAdding({ at })}
                    onMove={(b, at) => setMoveAsk({ booking: b, to: at })}
                  />
                </div>
              </>
            )}
          </div>
        </>
      )}
      <BookingSheet booking={booking} onClose={() => setBooking(null)} canEdit={canEdit} />
      {adding && <BookDialog open onOpenChange={(o) => !o && setAdding(null)} at={adding.at} />}
      <AlertDialog open={Boolean(moveAsk)} onOpenChange={(o) => !o && setMoveAsk(null)}>
        <AlertDialogContent className="text-[13px] sm:max-w-sm">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-[15px]">
              Move {moveAsk?.booking.customer.name ?? 'this booking'} to {moveAsk && dayAndClock(moveAsk.to)}?
            </AlertDialogTitle>
            <AlertDialogDescription className="text-[13px]">Any reminder moves with it.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className={buttonVariants({ variant: 'outline', size: 'sm' })}>
              Keep it
            </AlertDialogCancel>
            <AlertDialogAction
              className={buttonVariants({ size: 'sm' })}
              onClick={() => moveAsk && move.mutate(moveAsk)}
            >
              Move
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

function ViewSwitch({ view, onView }: { view: View; onView: (view: View) => void }) {
  return (
    <fieldset aria-label="View" className="flex rounded-lg bg-muted p-0.5 text-xs">
      {(['day', 'week', 'list'] as const).map((v) => (
        <button
          key={v}
          type="button"
          aria-pressed={view === v}
          onClick={() => onView(v)}
          className={cn(
            'rounded-md px-2 py-1 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring',
            view === v && 'bg-background text-foreground shadow-xs',
          )}
        >
          {VIEW_WORDS[v]}
        </button>
      ))}
    </fieldset>
  )
}

/** The week's days above the day view: pick one; a dot marks days with bookings. */
function DayStrip({
  days,
  date,
  bookings,
  onPick,
}: {
  days: Date[]
  date: Date
  bookings: BookingItem[]
  onPick: (day: Date) => void
}) {
  return (
    <div className="grid shrink-0 grid-cols-7 gap-1">
      {days.map((d) => {
        const count = bookings.filter((b) => b.status !== 'cancelled' && isSameDay(new Date(b.startsAt), d)).length
        const picked = isSameDay(d, date)
        return (
          <button
            key={d.toISOString()}
            type="button"
            aria-pressed={picked}
            aria-label={`${format(d, 'EEEE d MMM')}${count ? `, ${count} booked` : ''}`}
            onClick={() => onPick(d)}
            className={cn(
              'flex flex-col items-center gap-0.5 rounded-lg py-1.5 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring',
              picked && 'bg-accent',
            )}
          >
            <span
              className={cn(
                'text-[11px] font-medium tracking-wide text-muted-foreground uppercase',
                isToday(d) && 'text-primary',
              )}
            >
              {format(d, 'EEE')}
            </span>
            <span
              className={cn(
                'flex size-6 items-center justify-center rounded-full text-xs tabular-nums',
                isToday(d) ? 'bg-primary font-semibold text-primary-foreground' : 'text-foreground',
              )}
            >
              {format(d, 'd')}
            </span>
            <span className={cn('size-1 rounded-full', count ? 'bg-foreground/50' : 'bg-transparent')} />
          </button>
        )
      })}
    </div>
  )
}

/** Today, this week, who didn't come in the last 30 days, and how many the AI booked this week. */
function Stats({ onToday, onWeek }: { onToday: () => void; onWeek: () => void }) {
  const today = startOfDay(new Date())
  const thisWeek = startOfWeek(today, WEEK)
  const { data } = useQuery(bookingsQuery(subDays(today, 30), addWeeks(thisWeek, 1)))
  if (!data) return <Skeleton className="mx-4 mt-3 h-[66px] shrink-0 rounded-[10px] md:mx-6 md:h-[86px]" />
  const now = new Date()
  const on = data.filter((b) => b.status !== 'cancelled')
  const todays = on.filter((b) => isSameDay(new Date(b.startsAt), today))
  const next = todays.find((b) => b.status === 'booked' && new Date(b.startsAt) > now)
  const weeks = on.filter((b) => new Date(b.startsAt) >= thisWeek)
  const missed = data.filter((b) => b.status === 'no_show' && new Date(b.startsAt) < now)
  const stats: Stat[] = [
    {
      label: 'Today',
      value: todays.length,
      hint: next ? `Next at ${clock(new Date(next.startsAt))}` : todays.length ? 'None left today' : undefined,
      onClick: onToday,
    },
    { label: 'This week', value: weeks.length, onClick: onWeek },
    { label: 'Didn’t come', value: missed.length, hint: 'Last 30 days', tone: missed.length ? 'warning' : 'default' },
    { label: 'Booked by the AI', value: weeks.filter((b) => b.by === 'ai').length, hint: 'This week' },
  ]
  return <StatStrip stats={stats} />
}

function NoServices() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
      <p className="text-foreground">Nothing to book yet</p>
      <p className="max-w-xs text-muted-foreground">Give a product a booking length, and customers can book it.</p>
      <Button size="sm" variant="outline" asChild>
        <Link to="/products">Products</Link>
      </Button>
    </div>
  )
}
