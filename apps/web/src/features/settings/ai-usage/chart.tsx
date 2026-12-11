import { type AiUsageReport, formatUsd, USAGE_CHANNEL_LABELS, USAGE_CHANNELS } from '@harbor/shared'
import { format, parseISO } from 'date-fns'
import { BarChart, type BarRow, type Series } from '@/features/reports/charts'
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
      color: CHANNEL_COLOR[c],
    }))
    if (present.has('none')) series.push({ key: 'none', label: NOT_A_CHANNEL, color: OTHER_COLOR })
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
    color: RANKED_COLORS[i] as string,
  }))
  if (ranked.length > top.length || spent.has('none'))
    series.push({ key: 'other', label: by === 'agent' ? NOT_AN_AGENT : 'Other', color: OTHER_COLOR })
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

/** A compact strip of the period's days, stacked in the list's colours. No axis: hovering a day shows what it cost. */
export function DailyStrip({ rows, series, label }: { rows: BarRow[]; series: Series[]; label: string }) {
  return (
    <BarChart
      compact
      height={64}
      rows={rows}
      series={series}
      label={label}
      format={formatUsd}
      empty="No AI use in this period"
    />
  )
}
