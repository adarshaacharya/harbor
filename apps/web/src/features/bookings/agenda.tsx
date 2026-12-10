import type { BookingItem } from '@harbor/shared'
import { format, isSameDay, isToday, isTomorrow } from 'date-fns'
import { Bot } from 'lucide-react'
import { cn } from '@/lib/utils'
import { STATUS_WORDS, serviceColor, timeRange } from './parts'

const dayName = (day: Date) =>
  isToday(day)
    ? `Today, ${format(day, 'd MMM')}`
    : isTomorrow(day)
      ? `Tomorrow, ${format(day, 'd MMM')}`
      : format(day, 'EEEE d MMM')

/** Bookings one after another, grouped by day: the easiest read on a phone or for the morning's plan. */
export function Agenda({ bookings, onOpen }: { bookings: BookingItem[]; onOpen: (booking: BookingItem) => void }) {
  const days = bookings.reduce<{ day: Date; items: BookingItem[] }[]>((all, b) => {
    const at = new Date(b.startsAt)
    const last = all.at(-1)
    if (last && isSameDay(last.day, at)) last.items.push(b)
    else all.push({ day: at, items: [b] })
    return all
  }, [])
  return (
    <div className="flex flex-col gap-5">
      {days.map(({ day, items }) => (
        <section key={day.toISOString()} aria-label={dayName(day)} className="flex flex-col gap-1">
          <h2 className={cn('px-1 text-xs font-medium text-muted-foreground', isToday(day) && 'text-primary')}>
            {dayName(day)}
          </h2>
          <ul className="flex flex-col overflow-hidden rounded-lg border">
            {items.map((b) => {
              const off = b.status === 'cancelled' || b.status === 'no_show'
              return (
                <li key={b.id} className="border-b last:border-b-0">
                  <button
                    type="button"
                    onClick={() => onOpen(b)}
                    className="flex w-full items-center gap-3 px-3 py-2.5 text-start outline-none hover:bg-accent/50 focus-visible:bg-accent"
                  >
                    <span className="w-28 shrink-0 text-muted-foreground tabular-nums max-sm:w-20">{timeRange(b)}</span>
                    <span
                      className="h-8 w-[3px] shrink-0 rounded-full"
                      style={{ background: off ? 'var(--border)' : serviceColor(b.service.id) }}
                    />
                    <span className={cn('flex min-w-0 flex-1 flex-col', off && 'text-faint-foreground line-through')}>
                      <span className="flex items-center gap-1.5 truncate font-medium text-foreground">
                        {b.by === 'ai' && <Bot aria-label="Booked by the AI" className="size-3.5 shrink-0 text-ai" />}
                        <span className="truncate">{b.customer.name ?? 'Customer'}</span>
                      </span>
                      <span className="truncate text-xs text-muted-foreground">{b.service.name}</span>
                    </span>
                    {b.status !== 'booked' && (
                      <span className="shrink-0 text-xs text-muted-foreground">{STATUS_WORDS[b.status]}</span>
                    )}
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      ))}
    </div>
  )
}
