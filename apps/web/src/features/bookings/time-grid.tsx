import {
  type CollisionDetection,
  DndContext,
  type DragEndEvent,
  MouseSensor,
  TouchSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from '@dnd-kit/core'
import type { BookingItem } from '@harbor/shared'
import { addMinutes, format, isSameDay, isToday, startOfDay } from 'date-fns'
import { Bot, Plus } from 'lucide-react'
import type { CSSProperties } from 'react'
import { cn } from '@/lib/utils'
import { clock, dayAndClock, hourLabel, type OpenSpan, serviceColor, sideBySide, timeRange, useNow } from './parts'

/** One hour's height, and the size of a cell you can click or drop on. */
const HOUR_PX = 48
const CELL_MIN = 30
const CELLS = (24 * 60) / CELL_MIN
const minutesOf = (at: Date) => at.getHours() * 60 + at.getMinutes()

/**
 * A drop lands where the booking's top edge is, not where the pointer is, so it starts exactly at the highlighted
 * cell however it was picked up.
 */
const topEdge: CollisionDetection = ({ collisionRect, droppableRects, droppableContainers }) => {
  const x = collisionRect.left + collisionRect.width / 2
  const y = collisionRect.top + 2
  const hit = droppableContainers.find((c) => {
    const r = droppableRects.get(c.id)
    return r && x >= r.left && x < r.right && y >= r.top && y < r.bottom
  })
  return hit ? [{ id: hit.id, data: { droppableContainer: hit, value: 0 } }] : []
}

type Props = {
  days: Date[]
  bookings: BookingItem[]
  /** When the shop is open on a day. */
  open: (day: Date) => OpenSpan
  canEdit: boolean
  /** Day names across the top (the week); the day view has its own strip. */
  showDays: boolean
  onOpen: (booking: BookingItem) => void
  onBook: (at: Date) => void
  onMove: (booking: BookingItem, to: Date) => void
}

/**
 * Days of hours like a calendar app: closed hours greyed, a red line at now, bookings in their service's colour and
 * side by side when they overlap. Click a free time to book it; drag a booking to another time to move it.
 */
export function TimeGrid({ days, bookings, open, canEdit, showDays, onOpen, onBook, onMove }: Props) {
  const now = useNow()
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 6 } }),
  )
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    const booking = bookings.find((b) => b.id === active.id)
    const to = (over?.data.current as { at: Date } | undefined)?.at
    if (booking && to && to.getTime() !== new Date(booking.startsAt).getTime()) onMove(booking, to)
  }
  // Start at the first open hour of these days (or the first booking, if earlier), an hour before.
  const firstMinute = Math.min(
    ...days.map((d) => open(d)?.from ?? 9 * 60),
    ...bookings.map((b) => minutesOf(new Date(b.startsAt))),
  )
  const scrollToStart = (el: HTMLDivElement | null) => {
    if (el && !el.dataset.scrolled) {
      el.dataset.scrolled = '1'
      el.scrollTop = Math.max(0, (firstMinute / 60 - 1) * HOUR_PX)
    }
  }
  const cols = `44px repeat(${days.length}, minmax(0, 1fr))`

  return (
    <DndContext sensors={sensors} collisionDetection={topEdge} onDragEnd={onDragEnd}>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border">
        {showDays && (
          <div className="grid shrink-0 border-b" style={{ gridTemplateColumns: cols }}>
            <span />
            {days.map((d) => (
              <div
                key={d.toISOString()}
                className={cn(
                  'flex items-center justify-center gap-1.5 border-s py-1.5 max-sm:flex-col max-sm:gap-0',
                  isToday(d) && 'bg-primary/[0.04]',
                )}
              >
                <span
                  className={cn(
                    'text-[11px] font-medium tracking-wide text-muted-foreground uppercase',
                    isToday(d) && 'text-primary',
                  )}
                >
                  <span className="sm:hidden">{format(d, 'EEEEE')}</span>
                  <span className="max-sm:hidden">{format(d, 'EEE')}</span>
                </span>
                <span
                  className={cn(
                    'flex size-6 items-center justify-center rounded-full text-xs tabular-nums',
                    isToday(d) ? 'bg-primary font-semibold text-primary-foreground' : 'text-foreground',
                  )}
                >
                  {format(d, 'd')}
                </span>
              </div>
            ))}
          </div>
        )}
        <div ref={scrollToStart} className="min-h-0 flex-1 overflow-y-auto">
          <div className="relative grid" style={{ gridTemplateColumns: cols, height: 24 * HOUR_PX }}>
            <div className="relative">
              {Array.from({ length: 23 }, (_, i) => i + 1).map((h) => (
                <span
                  key={h}
                  className="absolute end-1.5 -translate-y-1/2 text-[11px] whitespace-nowrap text-faint-foreground tabular-nums"
                  style={{ top: h * HOUR_PX }}
                >
                  {hourLabel(h)}
                </span>
              ))}
            </div>
            {days.map((d) => (
              <DayColumn
                key={d.toISOString()}
                day={d}
                bookings={bookings.filter((b) => isSameDay(new Date(b.startsAt), d))}
                open={open(d)}
                now={now}
                canEdit={canEdit}
                onOpen={onOpen}
                onBook={onBook}
              />
            ))}
          </div>
        </div>
      </div>
    </DndContext>
  )
}

function DayColumn({
  day,
  bookings,
  open,
  now,
  canEdit,
  onOpen,
  onBook,
}: {
  day: Date
  bookings: BookingItem[]
  open: OpenSpan
  now: Date
  canEdit: boolean
  onOpen: (booking: BookingItem) => void
  onBook: (at: Date) => void
}) {
  const midnight = startOfDay(day)
  const today = isToday(day)
  const taken = bookings.filter((b) => b.status === 'booked')
  return (
    <div className={cn('relative border-s', today && 'bg-primary/[0.025]')}>
      {Array.from({ length: CELLS }, (_, i) => {
        const at = addMinutes(midnight, i * CELL_MIN)
        const start = i * CELL_MIN
        const closed = !open || start < open.from || start >= open.to
        const busy = taken.some((b) => new Date(b.startsAt) < addMinutes(at, CELL_MIN) && new Date(b.endsAt) > at)
        return (
          <Cell
            key={start}
            at={at}
            hourLine={i % 2 === 0 && i > 0}
            closed={closed}
            past={at < now}
            free={canEdit && !busy}
            onBook={onBook}
          />
        )
      })}
      {today && (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 z-20 h-0.5 bg-red-500"
          style={{ top: (minutesOf(now) / 60) * HOUR_PX }}
        >
          <span className="absolute -start-1 -top-1 size-2.5 rounded-full bg-red-500" />
        </div>
      )}
      {sideBySide(bookings).map(({ booking, col, cols }) => {
        const start = new Date(booking.startsAt)
        const minutes = (new Date(booking.endsAt).getTime() - start.getTime()) / 60_000
        return (
          <Block
            key={booking.id}
            booking={booking}
            movable={canEdit && booking.status === 'booked' && start > now}
            onOpen={() => onOpen(booking)}
            style={{
              top: (minutesOf(start) / 60) * HOUR_PX + 1,
              height: Math.max((minutes / 60) * HOUR_PX - 2, 20),
              left: `calc(${(col / cols) * 100}% + 2px)`,
              width: `calc(${100 / cols}% - 4px)`,
            }}
          />
        )
      })}
    </div>
  )
}

/** Half an hour of a day: greyed when the shop is closed, a drop target and a "book here" button when it's free. */
function Cell({
  at,
  hourLine,
  closed,
  past,
  free,
  onBook,
}: {
  at: Date
  hourLine: boolean
  closed: boolean
  past: boolean
  free: boolean
  onBook: (at: Date) => void
}) {
  const { setNodeRef, isOver } = useDroppable({ id: at.toISOString(), data: { at }, disabled: closed || past })
  return (
    <div
      ref={setNodeRef}
      className={cn(
        'group/cell relative',
        hourLine && 'border-t border-border/60',
        closed && 'bg-muted/60 dark:bg-black/30',
        isOver && 'bg-primary/15',
      )}
      style={{ height: (CELL_MIN / 60) * HOUR_PX }}
    >
      {isOver && (
        <span className="absolute start-1 top-0.5 z-30 text-[11px] font-medium text-primary tabular-nums">
          {clock(at)}
        </span>
      )}
      {free && !closed && !past && (
        <button
          type="button"
          tabIndex={-1}
          data-at={at.toISOString()}
          aria-label={`Book ${dayAndClock(at)}`}
          onClick={() => onBook(at)}
          className="absolute inset-0 flex items-center gap-1 rounded-sm px-1.5 text-[11px] text-muted-foreground opacity-0 hover:bg-accent/60 hover:opacity-100"
        >
          <Plus className="size-3" />
          {clock(at)}
        </button>
      )}
    </div>
  )
}

/** One booking, as tall as it lasts, in its service's colour; the AI's ones carry its mark. */
function Block({
  booking: b,
  movable,
  onOpen,
  style,
}: {
  booking: BookingItem
  movable: boolean
  onOpen: () => void
  style: CSSProperties
}) {
  const { listeners, setNodeRef, transform, isDragging } = useDraggable({ id: b.id, disabled: !movable })
  const off = b.status === 'cancelled' || b.status === 'no_show'
  const color = serviceColor(b.service.id)
  const minutes = (new Date(b.endsAt).getTime() - new Date(b.startsAt).getTime()) / 60_000
  // As many lines as fit: one under 35 minutes, the time under the name to an hour, then the service too.
  const short = minutes < 35
  const roomy = minutes >= 55
  const name = b.customer.name ?? 'Customer'
  return (
    <button
      ref={setNodeRef}
      type="button"
      data-starts={b.startsAt}
      // Only the pointer moves it here; from the keyboard it opens, and Move in the booking does the same.
      {...(movable ? listeners : {})}
      aria-label={`${name}, ${b.service.name}, ${timeRange(b)}${b.by === 'ai' ? ', booked by the AI' : ''}${off ? `, ${b.status === 'cancelled' ? 'cancelled' : 'didn’t come'}` : ''}`}
      onClick={onOpen}
      className={cn(
        'absolute z-10 flex min-w-0 flex-col overflow-hidden rounded-md border-s-[3px] px-1.5 py-0.5 text-start text-[11px] leading-tight ring-1 ring-background transition-shadow outline-none hover:shadow-sm focus-visible:ring-2 focus-visible:ring-ring',
        off && 'text-faint-foreground line-through',
        b.status === 'done' && 'opacity-70',
        movable && 'cursor-grab touch-manipulation active:cursor-grabbing',
        isDragging && 'z-40 shadow-lg',
      )}
      style={{
        ...style,
        borderInlineStartColor: off ? 'var(--border)' : color,
        background: off ? 'var(--muted)' : `color-mix(in oklab, ${color} 14%, var(--background))`,
        transform: transform ? `translate3d(${transform.x}px, ${transform.y}px, 0)` : undefined,
      }}
    >
      <span className={cn('flex min-w-0 items-center gap-1', short && 'whitespace-nowrap')}>
        {b.by === 'ai' && <Bot aria-hidden className="size-3 shrink-0 text-ai" />}
        <span className="truncate font-medium text-foreground">{name}</span>
        {short && <span className="truncate text-muted-foreground">{clock(new Date(b.startsAt))}</span>}
      </span>
      {!short && (
        <>
          <span className="truncate text-muted-foreground tabular-nums">{timeRange(b)}</span>
          {roomy && <span className="truncate text-muted-foreground">{b.service.name}</span>}
        </>
      )}
    </button>
  )
}
