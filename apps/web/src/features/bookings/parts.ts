import { type BookingItem, type BookingStatus, type BusinessHours, shopTime, type Weekday } from '@harbor/shared'
import { format, startOfDay } from 'date-fns'
import { useSyncExternalStore } from 'react'

export type View = 'day' | 'week' | 'list'

export const STATUS_WORDS: Record<BookingStatus, string> = {
  booked: 'Booked',
  cancelled: 'Cancelled',
  done: 'Done',
  no_show: 'Didn’t come',
}

/** The calendar's weeks start on Monday. */
export const WEEK = { weekStartsOn: 1 } as const

// --- Clock style ------------------------------------------------------------------------------------

/** Whether this device writes times as "3 PM" rather than "15:00". */
const H12 = new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions().hour12 ?? false

/** A time the way this device writes it: "3 PM", "3:30 PM" or "15:30". */
export const clock = (at: Date) => format(at, H12 ? (at.getMinutes() ? 'h:mm a' : 'h a') : 'HH:mm')

/** An hour's label on the side of the grid. */
export const hourLabel = (hour: number) =>
  H12 ? format(new Date(2000, 0, 1, hour), 'h a') : `${String(hour).padStart(2, '0')}:00`

/** "Fri 11 Dec, 3 PM" */
export const dayAndClock = (at: Date) => `${format(at, 'EEE d MMM')}, ${clock(at)}`

/** One booking's time, "3 – 3:45 PM" or "15:00 – 15:45". */
export function timeRange(b: Pick<BookingItem, 'startsAt' | 'endsAt'>) {
  const start = new Date(b.startsAt)
  const end = new Date(b.endsAt)
  // "11 – 11:45 AM": the AM or PM once when both ends share it.
  const first = H12 && format(start, 'a') === format(end, 'a') ? clock(start).replace(/ [AP]M$/, '') : clock(start)
  return `${first} – ${clock(end)}`
}

// --- Now ----------------------------------------------------------------------------------------------

const everyMinute = (tick: () => void) => {
  const id = setInterval(tick, 30_000)
  return () => clearInterval(id)
}
const thisMinute = () => Math.floor(Date.now() / 60_000) * 60_000

/** The current minute, kept fresh so the "now" line moves on its own. */
export function useNow() {
  return new Date(useSyncExternalStore(everyMinute, thisMinute))
}

// --- Saved view ---------------------------------------------------------------------------------------

const VIEW_KEY = 'harbor.bookings.view'

/** The view this device used last; phones start on one day, wider screens on the week. */
export function firstView(): View {
  try {
    const saved = localStorage.getItem(VIEW_KEY)
    if (saved === 'day' || saved === 'week' || saved === 'list') return saved
  } catch {}
  return window.matchMedia('(max-width: 767px)').matches ? 'day' : 'week'
}

export function saveView(view: View) {
  try {
    localStorage.setItem(VIEW_KEY, view)
  } catch {}
}

// --- Opening hours ------------------------------------------------------------------------------------

/** Minutes past this device's midnight when the shop opens and closes on a day; null when it's closed all day. */
export type OpenSpan = { from: number; to: number } | null

/**
 * When the shop is open on a calendar day, from its opening hours in its own time zone. Without the hours yet, the
 * whole day counts as open so nothing is greyed by mistake.
 */
export function openSpan(day: Date, shop?: { timezone: string; businessHours: BusinessHours }): OpenSpan {
  if (!shop) return { from: 0, to: 24 * 60 }
  const hours = shop.businessHours.days[format(day, 'EEE').toLowerCase() as Weekday]
  if (!hours?.open) return null
  const key = format(day, 'yyyy-MM-dd')
  const midnight = startOfDay(day).getTime()
  const at = (clockTime: string) =>
    Math.min(24 * 60, Math.max(0, (shopTime(key, clockTime, shop.timezone).getTime() - midnight) / 60_000))
  return { from: at(hours.from), to: at(hours.to) }
}

// --- Colours ------------------------------------------------------------------------------------------

/** Hues spread round the wheel, so neighbouring services look different. */
const HUES = [255, 155, 40, 330, 205, 95, 290, 15]

/** A service's own colour, the same every time from its id. */
export function serviceColor(serviceId: string) {
  let hash = 0
  for (const ch of serviceId) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0
  return `oklch(0.62 0.14 ${HUES[hash % HUES.length]})`
}

// --- Side by side -------------------------------------------------------------------------------------

/**
 * Lays out a day's bookings like Google Calendar: ones that overlap share the width, each in the first column
 * free at its start; a group of overlapping bookings uses as many columns as its busiest moment needs.
 */
export function sideBySide(items: BookingItem[]) {
  const sorted = [...items].sort(
    (a, b) => +new Date(a.startsAt) - +new Date(b.startsAt) || +new Date(b.endsAt) - +new Date(a.endsAt),
  )
  const placed: { booking: BookingItem; col: number; cols: number }[] = []
  let group: typeof placed = []
  let colEnds: number[] = []
  let groupEnd = 0
  const close = () => {
    for (const p of group) p.cols = colEnds.length
    group = []
    colEnds = []
  }
  for (const booking of sorted) {
    const start = +new Date(booking.startsAt)
    const end = +new Date(booking.endsAt)
    if (group.length && start >= groupEnd) close()
    let col = colEnds.findIndex((e) => e <= start)
    if (col === -1) col = colEnds.length
    colEnds[col] = end
    groupEnd = Math.max(groupEnd, end)
    const p = { booking, col, cols: 1 }
    group.push(p)
    placed.push(p)
  }
  close()
  return placed
}
