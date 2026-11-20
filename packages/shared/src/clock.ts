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
