import { type AiUsageReport, formatUsd, USAGE_CHANNEL_LABELS, USAGE_CHANNELS } from '@harbor/shared'
import { format, parseISO } from 'date-fns'
import type { BarRow, Series } from '@/features/reports/charts'
import { cn } from '@/lib/utils'
import { CHANNEL_COLOR, OTHER_COLOR, RANKED_COLORS } from './colors'

export type SplitBy = 'agent' | 'channel' | 'model'

/** Plain names for spend that isn't one channel's or one agent's. */
export const NOT_A_CHANNEL = 'Assistant & routines'
export const NOT_AN_AGENT = 'Search & other'

type Day = AiUsageReport['daily'][number]

/**
 * The day's spend split one way. Channels keep their own colours; agents and models are ranked by spend, the top few
 * coloured and the rest grey, last in the stack.
 */
export function splitSeries(data: AiUsageReport, by: SplitBy): { series: Series[]; rows: BarRow[] } {
  const rowOf = (d: Day, values: Record<string, number>): BarRow => ({
    key: d.date,
    label: format(parseISO(d.date), 'd MMM'),
    title: format(parseISO(d.date), 'EEE d MMM'),
    values,
  })
  if (by === 'channel') {
    const present = new Set(data.channels.map((c) => c.channel ?? 'none'))
    const series: Series[] = USAGE_CHANNELS.filter((c) => present.has(c)).map((c) => ({
      key: c,
      label: USAGE_CHANNEL_LABELS[c],
      className: CHANNEL_COLOR[c],
    }))
    if (present.has('none')) series.push({ key: 'none', label: NOT_A_CHANNEL, className: OTHER_COLOR })
    return { series, rows: data.daily.map((d) => rowOf(d, d.channels)) }
  }
  const pick = (d: Day) => (by === 'agent' ? d.agents : d.models)
  const named =
    by === 'agent'
      ? new Map(data.agents.map((a) => [a.key ?? 'none', a.name]))
      : new Map(data.models.map((m) => [`${m.provider}/${m.model}`, m.model]))
  const spent = new Map<string, number>()
  for (const d of data.daily) for (const [k, c] of Object.entries(pick(d))) spent.set(k, (spent.get(k) ?? 0) + c)
  const ranked = [...spent]
    .filter(([k, c]) => c > 0 && k !== 'none')
    .sort((a, b) => b[1] - a[1])
    .map(([k]) => k)
  const top = ranked.slice(0, RANKED_COLORS.length)
  const series: Series[] = top.map((k, i) => ({
    key: k,
    label: named.get(k) ?? k,
    className: RANKED_COLORS[i] as string,
  }))
  if (ranked.length > top.length || spent.has('none'))
    series.push({ key: 'other', label: by === 'agent' ? NOT_AN_AGENT : 'Other', className: OTHER_COLOR })
  return {
    series,
    rows: data.daily.map((d) => {
      const values: Record<string, number> = {}
      for (const [k, c] of Object.entries(pick(d))) {
        const key = top.includes(k) ? k : 'other'
        values[key] = (values[key] ?? 0) + c
      }
      return rowOf(d, values)
    }),
  }
}

/**
 * A compact strip of the period's days, each bar scaled to the busiest day and stacked in the list's colours. No axis:
 * hovering or focusing a day shows what it cost.
 */
export function DailyStrip({ rows, series, label }: { rows: BarRow[]; series: Series[]; label: string }) {
  const totals = rows.map((r) => series.reduce((sum, s) => sum + (r.values[s.key] ?? 0), 0))
  const max = Math.max(...totals, 0)
  const first = rows[0]
  const last = rows.at(-1)
  return (
    <figure aria-label={label} className="flex flex-col gap-1.5">
      <div className="relative flex h-16 items-end gap-0.5 border-b">
        {max === 0 && (
          <span className="absolute inset-0 flex items-center justify-center text-muted-foreground">
            No AI use in this period
          </span>
        )}
        {rows.map((row, i) => {
          const total = totals[i] ?? 0
          const edge =
            i < rows.length / 5 ? 'start-0' : i > (rows.length * 4) / 5 ? 'end-0' : 'start-1/2 -translate-x-1/2'
          return (
            <button
              type="button"
              key={row.key}
              aria-label={`${row.title}: ${formatUsd(total)}`}
              className="group relative flex h-full min-w-0 flex-1 cursor-default items-end rounded-t-[3px] outline-none hover:bg-muted/70 focus-visible:bg-muted/70"
            >
              {total > 0 && (
                <span
                  style={{ height: `${Math.max(4, (total / max) * 100)}%` }}
                  className="flex w-full flex-col-reverse overflow-hidden rounded-t-[3px]"
                >
                  {series.map((s) => {
                    const value = row.values[s.key] ?? 0
                    return value > 0 ? (
                      <span key={s.key} style={{ flexGrow: value }} className={cn('basis-0', s.className)} />
                    ) : null
                  })}
                </span>
              )}
              <span
                role="tooltip"
                className={cn(
                  'pointer-events-none absolute bottom-full z-10 mb-1 hidden gap-3 rounded-md border bg-popover px-2 py-1 text-xs whitespace-nowrap text-popover-foreground shadow-sm group-hover:flex group-focus-visible:flex',
                  edge,
                )}
              >
                <span className="text-muted-foreground">{row.title}</span>
                <span className="font-medium tabular-nums">{formatUsd(total)}</span>
              </span>
            </button>
          )
        })}
      </div>
      {first && last && (
        <div aria-hidden="true" className="flex justify-between text-[11px] text-muted-foreground">
          <span>{first.label}</span>
          <span>{last.label}</span>
        </div>
      )}
    </figure>
  )
}
