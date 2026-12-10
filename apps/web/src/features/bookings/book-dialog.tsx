import type { BookingItem } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { format, isSameDay, startOfDay } from 'date-fns'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { bookingServicesQuery, bookingSlotsQuery, contactsQuery, createBooking, updateBooking } from '@/lib/api'
import { cn } from '@/lib/utils'
import { clock } from './parts'

/**
 * Book a service for a customer, or move a booking: pick the service and customer (fixed when moving), then one of
 * the open times. Only open times show, so a booking can't clash. Opened from a free time on the calendar, that day
 * comes first and the time is picked already when it's open for the service.
 */
export function BookDialog({
  open,
  onOpenChange,
  moving,
  at,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Set to move this booking instead of making a new one. */
  moving?: BookingItem
  /** The time clicked on the calendar. */
  at?: Date
}) {
  const queryClient = useQueryClient()
  const { data: services = [] } = useQuery({ ...bookingServicesQuery, enabled: open })
  const [serviceId, setServiceId] = useState(moving?.service.id ?? '')
  const [customer, setCustomer] = useState<{ id: string; name: string | null } | null>(moving?.customer ?? null)
  const [search, setSearch] = useState('')
  const [picked, setSlot] = useState<string | null>(null)
  // A shop with one service books that one.
  const service = serviceId || (!moving && services.length === 1 ? (services[0]?.id ?? '') : '')
  const { data: found } = useQuery({
    ...contactsQuery({ table: { page: 1, perPage: 6, search, sort: [], filters: [] } }),
    enabled: open && !moving && search.trim().length > 1,
  })
  const { data: slots = [], isPending: loadingSlots } = useQuery({
    ...bookingSlotsQuery(service),
    enabled: open && Boolean(service),
  })
  const clicked = at && slots.find((s) => new Date(s).getTime() === at.getTime())
  const slot = picked ?? clicked ?? null
  const save = useMutation({
    mutationFn: async () => {
      if (moving) await updateBooking(moving.id, { startsAt: slot ?? undefined })
      else await createBooking({ productId: service, contactId: customer?.id ?? '', startsAt: slot ?? '' })
    },
    onSuccess: () => {
      toast.success(moving ? 'Moved' : 'Booked')
      void queryClient.invalidateQueries({ queryKey: ['bookings'] })
      onOpenChange(false)
    },
    onError: (err) => toast.error(err.message),
  })
  // Open times grouped by day, so the list reads as a short schedule.
  const days = slots.reduce<{ day: Date; times: string[] }[]>((all, s) => {
    const when = new Date(s)
    if (at && when < startOfDay(at)) return all
    const last = all.at(-1)
    if (last && isSameDay(last.day, when)) last.times.push(s)
    else all.push({ day: when, times: [s] })
    return all
  }, [])
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent aria-describedby={undefined} className="text-[13px] sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-[15px]">
            {moving ? `Move ${moving.customer.name ?? 'booking'}` : 'Book'}
          </DialogTitle>
        </DialogHeader>
        {!moving && (
          <Select
            value={service}
            onValueChange={(v) => {
              setServiceId(v)
              setSlot(null)
            }}
          >
            <SelectTrigger aria-label="Service" className="w-full">
              <SelectValue placeholder="Service" />
            </SelectTrigger>
            <SelectContent>
              {services.map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  {s.name} · {s.durationMinutes} min
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        {!moving &&
          (customer ? (
            <div className="flex items-center justify-between rounded-md border px-3 py-2">
              <span className="text-foreground">{customer.name ?? 'Customer'}</span>
              <button
                type="button"
                className="text-xs text-muted-foreground hover:text-foreground"
                onClick={() => setCustomer(null)}
              >
                Change
              </button>
            </div>
          ) : (
            <div className="flex flex-col gap-1">
              <Input
                aria-label="Customer"
                placeholder="Customer’s name or phone"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="h-8 text-[13px]"
              />
              {found?.items.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setCustomer({ id: c.id, name: c.name })}
                  className="rounded-md px-2 py-1.5 text-start hover:bg-muted"
                >
                  {c.name ?? c.phone ?? 'Customer'}
                  {c.phone && c.name && <span className="ms-2 text-xs text-muted-foreground">{c.phone}</span>}
                </button>
              ))}
            </div>
          ))}
        {service && (
          <div className="flex max-h-64 flex-col gap-2.5 overflow-y-auto">
            {at && !loadingSlots && !clicked && (
              <p className="text-muted-foreground">{clock(at)} isn’t free for this service. Pick another time.</p>
            )}
            {loadingSlots ? (
              <p className="text-muted-foreground">Finding open times…</p>
            ) : days.length === 0 ? (
              <p className="text-muted-foreground">No open times in the next two weeks.</p>
            ) : (
              days.map(({ day, times }) => (
                <div key={day.toISOString()} className="flex flex-col gap-1">
                  <span className="text-xs text-muted-foreground">{format(day, 'EEEE d MMM')}</span>
                  <div className="flex flex-wrap gap-1.5">
                    {times.map((t) => (
                      <button
                        key={t}
                        type="button"
                        aria-pressed={slot === t}
                        onClick={() => setSlot(t)}
                        className={cn(
                          'rounded-md border px-2 py-1 tabular-nums hover:bg-muted',
                          slot === t && 'border-foreground bg-foreground text-background hover:bg-foreground',
                        )}
                      >
                        {clock(new Date(t))}
                      </button>
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>
        )}
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button size="sm" disabled={!slot || (!moving && !customer) || save.isPending} onClick={() => save.mutate()}>
            {moving ? 'Move' : 'Book'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
