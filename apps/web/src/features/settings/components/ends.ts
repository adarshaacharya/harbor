import { format, parseISO } from 'date-fns'

/** An entry's last day for its row: "until 5 Dec", or "ended 5 Dec" once past it. */
export function endsText({ endsOn, ended }: { endsOn: string | null; ended: boolean }) {
  if (!endsOn) return null
  return `${ended ? 'ended' : 'until'} ${format(parseISO(endsOn), 'd MMM')}`
}

/** Today as a date field's value, so the picker starts from today. */
export const today = () => format(new Date(), 'yyyy-MM-dd')
