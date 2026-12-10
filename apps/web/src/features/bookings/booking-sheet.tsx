import type { BookingItem, BookingStatus } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { format, startOfDay, subYears } from 'date-fns'
import { Bot } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { bookingsQuery, updateBooking } from '@/lib/api'
import { BookDialog } from './book-dialog'
import { STATUS_WORDS, serviceColor, timeRange } from './parts'

/** A booking's details, the customer's earlier visits, and what can be done to it. */
export function BookingSheet({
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
        <SheetContent className="flex flex-col gap-4 overflow-y-auto text-[13px]">
          {b && (
            <>
              <SheetHeader className="pb-0">
                <SheetTitle className="text-[15px]">{b.customer.name ?? 'Customer'}</SheetTitle>
              </SheetHeader>
              <dl className="grid grid-cols-[6rem_1fr] gap-y-2 px-4">
                <dt className="text-muted-foreground">Service</dt>
                <dd className="flex items-center gap-1.5">
                  <span className="size-2 rounded-full" style={{ background: serviceColor(b.service.id) }} />
                  {b.service.name}
                </dd>
                <dt className="text-muted-foreground">When</dt>
                <dd>
                  {format(new Date(b.startsAt), 'EEEE d MMM')}, {timeRange(b)}
                </dd>
                <dt className="text-muted-foreground">Status</dt>
                <dd className="flex items-center gap-1">
                  {STATUS_WORDS[b.status]}
                  {b.by === 'ai' && (
                    <span className="flex items-center gap-1 text-muted-foreground">
                      · <Bot className="size-3 text-ai" /> {b.moved ? 'moved by the AI' : 'by the AI'}
                    </span>
                  )}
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
                <Button size="sm" variant="outline" asChild>
                  <Link to="/customers" search={{ segment: 'all', customer: b.customer.id }}>
                    Customer
                  </Link>
                </Button>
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
              <Visits booking={b} />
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

/** The customer's visits already past, before this booking (the last two years), newest first. */
function Visits({ booking }: { booking: BookingItem }) {
  const { data = [], isPending } = useQuery(
    bookingsQuery(startOfDay(subYears(new Date(), 2)), new Date(booking.startsAt), booking.customer.id),
  )
  const now = new Date()
  const visits = data
    .filter((v) => v.id !== booking.id && v.status !== 'cancelled' && new Date(v.startsAt) < now)
    .reverse()
  if (isPending) return null
  return (
    <section className="flex flex-col gap-1.5 border-t px-4 pt-4">
      <h3 className="text-xs font-medium text-muted-foreground">
        {visits.length ? `Earlier visits (${visits.length})` : 'First visit'}
      </h3>
      {visits.slice(0, 6).map((v) => (
        <div key={v.id} className="flex items-center gap-2">
          <span className="w-20 shrink-0 text-muted-foreground tabular-nums">
            {format(new Date(v.startsAt), 'd MMM yyyy')}
          </span>
          <span className="size-1.5 shrink-0 rounded-full" style={{ background: serviceColor(v.service.id) }} />
          <span className="min-w-0 flex-1 truncate">{v.service.name}</span>
          {v.status !== 'done' && <span className="text-xs text-muted-foreground">{STATUS_WORDS[v.status]}</span>}
        </div>
      ))}
    </section>
  )
}
