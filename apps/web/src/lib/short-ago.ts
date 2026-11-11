import { differenceInMinutes, format } from 'date-fns'

/** How long ago, in as few letters as a list row has room for: "now", "5m", "3h", "2d", then "4 Nov". */
export function shortAgo(at: string | Date) {
  const minutes = differenceInMinutes(new Date(), new Date(at))
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes}m`
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)}h`
  if (minutes < 7 * 24 * 60) return `${Math.floor(minutes / (24 * 60))}d`
  return format(new Date(at), 'd MMM')
}
