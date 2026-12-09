import type { BookingItem, BookingStatus } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { addDays, addWeeks, format, isSameDay, startOfWeek } from 'date-fns'
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { useAbility } from '@/hooks/use-ability'
import { bookingsQuery, updateBooking } from '@/lib/api'
import { cn } from '@/lib/utils'
import { BookDialog } from './book-dialog'

/** One hour's height in the week view. */
const HOUR_PX = 48
/** Hours shown when nothing is booked earlier or later. */
const FIRST_HOUR = 9
const LAST_HOUR = 19

const STATUS_WORDS: Record<BookingStatus, string> = {
  booked: 'Booked',
  cancelled: 'Cancelled',
  done: 'Done',
  no_show: 'Didn’t come',
}

/**
 * Bookings: the week's appointments by day and hour, made by the AI in chats or by the team. Moved by the AI shows in
 * blue, cancelled struck through. Book adds one at an open time; a booking opens to move, finish or cancel it.
 */
export function BookingsPage() {
  const canEdit = useAbility().can('update', 'Order')
  const [week, setWeek] = useState(() => startOfWeek(new Date(), { weekStartsOn: 1 }))
  const [booking, setBooking] = useState<BookingItem | null>(null)
  const [adding, setAdding] = useState(false)
  const end = addWeeks(week, 1)
  const { data: items = [], isPending } = useQuery(bookingsQuery(week, end))
  const days = Array.from({ length: 7 }, (_, i) => addDays(week, i))
  const hours = items.flatMap((b) => [new Date(b.startsAt).getHours(), new Date(b.endsAt).getHours() + 1])
  const first = Math.min(FIRST_HOUR, ...hours)
  const last = Math.max(LAST_HOUR, ...hours)
  const rows = Array.from({ length: last - first }, (_, i) => first + i)

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto text-[13px]">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b px-4 md:px-6">
        <h1 className="text-[15px] font-semibold tracking-[-0.01em] text-foreground">Bookings</h1>
        <span className="text-xs text-muted-foreground">
          {format(week, 'd MMM')} – {format(addDays(week, 6), 'd MMM')}
        </span>
        <span className="flex-1" />
        <Button
          size="icon"
          variant="ghost"
          className="size-7"
          aria-label="Last week"
          onClick={() => setWeek(addWeeks(week, -1))}
        >
          <ChevronLeft className="size-4" />
        </Button>
        <Button size="sm" variant="outline" onClick={() => setWeek(startOfWeek(new Date(), { weekStartsOn: 1 }))}>
          Today
        </Button>
        <Button
          size="icon"
          variant="ghost"
          className="size-7"
          aria-label="Next week"
          onClick={() => setWeek(addWeeks(week, 1))}
        >
          <ChevronRight className="size-4" />
        </Button>
        {canEdit && (
          <Button size="sm" onClick={() => setAdding(true)}>
            <Plus data-icon="inline-start" />
            Book
          </Button>
        )}
      </header>
      <div className="p-4 md:p-6">
        {isPending ? (
          <Skeleton className="h-96 rounded-xl" />
        ) : (
          <div className="overflow-x-auto rounded-lg border">
            <div className="grid min-w-[720px] grid-cols-[44px_repeat(7,minmax(0,1fr))]">
              <div>
                <div className="h-8 border-b" />
                {rows.map((h) => (
                  <div
                    key={h}
                    style={{ height: HOUR_PX }}
                    className="pe-1.5 text-end text-[11px] text-faint-foreground"
                  >
                    {h}
                  </div>
                ))}
              </div>
              {days.map((day) => (
                <div key={day.toISOString()} className="border-s">
                  <div
                    className={cn(
                      'flex h-8 items-center justify-center border-b text-[11px] tracking-[0.04em] text-muted-foreground uppercase',
                      isSameDay(day, new Date()) && 'font-semibold text-foreground',
                    )}
                  >
                    {format(day, 'EEE d')}
                  </div>
                  <div className="relative" style={{ height: rows.length * HOUR_PX }}>
                    {rows.map((h) => (
                      <div key={h} style={{ height: HOUR_PX }} className="border-b border-border/60" />
                    ))}
                    {items
                      .filter((b) => isSameDay(new Date(b.startsAt), day))
                      .map((b) => (
                        <Block key={b.id} booking={b} firstHour={first} onOpen={() => setBooking(b)} />
                      ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
        {!isPending && items.length === 0 && <p className="mt-3 text-muted-foreground">Nothing booked this week.</p>}
      </div>
      <BookingSheet booking={booking} onClose={() => setBooking(null)} canEdit={canEdit} />
      {adding && <BookDialog open={adding} onOpenChange={setAdding} />}
    </div>
  )
}

/** One booking in the week, as tall as it lasts. */
function Block({ booking: b, firstHour, onOpen }: { booking: BookingItem; firstHour: number; onOpen: () => void }) {
  const start = new Date(b.startsAt)
  const minutes = (new Date(b.endsAt).getTime() - start.getTime()) / 60_000
  const top = ((start.getHours() - firstHour) * 60 + start.getMinutes()) * (HOUR_PX / 60)
  const off = b.status === 'cancelled' || b.status === 'no_show'
  return (
    <button
      type="button"
      onClick={onOpen}
      style={{ top: top + 1, height: Math.max((minutes * HOUR_PX) / 60 - 3, 22) }}
      className={cn(
        'absolute inset-x-1 overflow-hidden rounded-md border border-s-[3px] bg-card px-1.5 py-1 text-start hover:bg-muted',
        b.moved && b.by === 'ai' && 'border-s-blue-600 bg-blue-500/8',
        b.status === 'booked' && !b.moved && 'border-s-foreground',
        off && 'border-s-border text-faint-foreground line-through',
      )}
    >
      <span className="block truncate text-xs font-medium">{b.customer.name ?? 'Customer'}</span>
      <span className="block truncate text-[11px] text-muted-foreground">{b.service.name}</span>
    </button>
  )
}

/** A booking's details, with what can be done to it. */
function BookingSheet({
  booking: b,
  onClose,
  canEdit,
}: {
  booking: BookingItem | null
  onClose: () => void
  canEdit: boolean
}) {
  const queryClient = useQueryClient()
  const [moving, setMoving] = useState(false)
  const set = useMutation({
    mutationFn: (status: BookingStatus) => updateBooking(b?.id ?? '', { status }),
    onSuccess: (_, status) => {
      toast.success(STATUS_WORDS[status])
      void queryClient.invalidateQueries({ queryKey: ['bookings'] })
      onClose()
    },
    onError: (err) => toast.error(err.message),
  })
  return (
    <>
      <Sheet open={Boolean(b) && !moving} onOpenChange={(open) => !open && onClose()}>
        <SheetContent className="flex flex-col gap-4 text-[13px]">
          {b && (
            <>
              <SheetHeader className="px-0">
                <SheetTitle className="text-[15px]">{b.customer.name ?? 'Customer'}</SheetTitle>
              </SheetHeader>
              <dl className="grid grid-cols-[6rem_1fr] gap-y-2 px-4">
                <dt className="text-muted-foreground">Service</dt>
                <dd>{b.service.name}</dd>
                <dt className="text-muted-foreground">When</dt>
                <dd>
                  {format(new Date(b.startsAt), 'EEEE d MMM, HH:mm')}–{format(new Date(b.endsAt), 'HH:mm')}
                </dd>
                <dt className="text-muted-foreground">Status</dt>
                <dd>
                  {STATUS_WORDS[b.status]}
                  {b.by === 'ai' && <span className="text-muted-foreground"> · by the AI</span>}
                </dd>
                {b.note && (
                  <>
                    <dt className="text-muted-foreground">Note</dt>
                    <dd>{b.note}</dd>
                  </>
                )}
              </dl>
              <div className="flex flex-wrap gap-2 px-4">
                {b.conversationId && (
                  <Button size="sm" variant="outline" asChild>
                    <Link to="/inbox/$conversationId" params={{ conversationId: b.conversationId }}>
                      Open chat
                    </Link>
                  </Button>
                )}
                {canEdit && b.status === 'booked' && (
                  <>
                    <Button size="sm" variant="outline" onClick={() => setMoving(true)}>
                      Move
                    </Button>
                    <Button size="sm" variant="outline" disabled={set.isPending} onClick={() => set.mutate('done')}>
                      Done
                    </Button>
                    <Button size="sm" variant="ghost" disabled={set.isPending} onClick={() => set.mutate('no_show')}>
                      Didn’t come
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-destructive hover:text-destructive"
                      disabled={set.isPending}
                      onClick={() => set.mutate('cancelled')}
                    >
                      Cancel booking
                    </Button>
                  </>
                )}
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
      {b && moving && (
        <BookDialog
          open={moving}
          moving={b}
          onOpenChange={(open) => {
            setMoving(open)
            if (!open) onClose()
          }}
        />
      )}
    </>
  )
}
