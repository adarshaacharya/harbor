/** Clock times in a shop's own time zone: quiet hours for follow-ups and alerts. */

/** Minutes past local midnight in a time zone. */
export function localMinutes(timezone: string, at: Date) {
  const [h = 0, m = 0] = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
    .format(at)
    .split(':')
    .map(Number)
  return h * 60 + m
}
const toMinutes = (clock: string) => {
  const [h = 0, m = 0] = clock.split(':').map(Number)
  return h * 60 + m
}

/** When the shop's quiet hours end, or undefined when it is fine to message now. */
export function quietUntil(timezone: string, quiet: { from: string; to: string }, at = new Date()) {
  const now = localMinutes(timezone, at)
  const from = toMinutes(quiet.from)
  const to = toMinutes(quiet.to)
  const inside = from <= to ? now >= from && now < to : now >= from || now < to
  if (!inside) return undefined
  const wait = (to - now + 24 * 60) % (24 * 60)
  return new Date(at.getTime() + wait * 60_000)
}

/** How far a time zone is ahead of UTC at a moment, in minutes. */
function zoneOffset(timezone: string, at: Date) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(at)
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value)
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'))
  return Math.round((asUtc - at.getTime()) / 60_000)
}

/** The moment a shop's clock shows `clock` (HH:MM) on `day` (YYYY-MM-DD), in its time zone. */
export function shopTime(day: string, clock: string, timezone: string) {
  const [y = 0, mo = 1, d = 1] = day.split('-').map(Number)
  const guess = Date.UTC(y, mo - 1, d, ...(clock.split(':').map(Number) as [number, number]))
  // Two passes settle the offset around a daylight-saving change.
  const first = guess - zoneOffset(timezone, new Date(guess)) * 60_000
  return new Date(guess - zoneOffset(timezone, new Date(first)) * 60_000)
}

/** The shop's calendar day (YYYY-MM-DD) and weekday (mon…sun) at a moment. */
export function shopDay(timezone: string, at: Date) {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(at)
  const weekday = new Intl.DateTimeFormat('en-US', { timeZone: timezone, weekday: 'short' })
    .format(at)
    .toLowerCase()
    .slice(0, 3) as 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun'
  return { day, weekday }
}

/**
 * Start times a service fits in: inside the shop's hours on each open day from `from` to `until`, every `stepMinutes`,
 * not overlapping anything in `busy`. Times before `from` (now, plus notice) never come back.
 */
export function openSlots(input: {
  hours: Record<'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun', { open: boolean; from: string; to: string }>
  timezone: string
  durationMinutes: number
  busy: { start: Date; end: Date }[]
  from: Date
  until: Date
  stepMinutes?: number
}) {
  const step = (input.stepMinutes ?? 30) * 60_000
  const length = input.durationMinutes * 60_000
  const slots: Date[] = []
  for (let t = input.from.getTime(); t < input.until.getTime() + 86_400_000; t += 86_400_000) {
    const { day, weekday } = shopDay(input.timezone, new Date(t))
    const hours = input.hours[weekday]
    if (!hours?.open) continue
    const open = shopTime(day, hours.from, input.timezone).getTime()
    const close = shopTime(day, hours.to, input.timezone).getTime()
    for (let start = open; start + length <= close; start += step) {
      if (start < input.from.getTime() || start >= input.until.getTime()) continue
      const end = start + length
      if (input.busy.some((b) => start < b.end.getTime() && end > b.start.getTime())) continue
      if (!slots.some((s) => s.getTime() === start)) slots.push(new Date(start))
    }
  }
  return slots
}
