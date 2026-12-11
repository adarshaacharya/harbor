import { areaY, barY, defineChart, lineY, stack } from '@tanstack/charts'
import { crosshair } from '@tanstack/charts/crosshair'
import { Chart } from '@tanstack/charts/react/tooltip'
import { scaleBand } from '@tanstack/charts/scales/band'
import { scaleLinear } from '@tanstack/charts/scales/linear'
import { scalePoint } from '@tanstack/charts/scales/point'
import { tooltip } from '@tanstack/charts/tooltip'
import { type ReactNode, useMemo } from 'react'
import { cn } from '@/lib/utils'

/** One coloured part of a chart; `color` is any CSS colour, usually a theme variable, so it follows dark mode. */
export type Series = { key: string; label: string; color: string }
export type BarRow = { key: string; label: string; title: string; values: Record<string, number> }

/** 1, 2, 2.5 or 5 times a power of ten: a round top for the y-axis. */
function niceMax(value: number) {
  if (value <= 0) return 4
  const power = 10 ** Math.floor(Math.log10(value))
  const step = [1, 2, 2.5, 5, 10].find((s) => s * power >= value) ?? 10
  return step * power
}

// Tick labels and the axis take the muted text colour from the chart's wrapper; gridlines are the border colour.
const TICK_LABELS = { fontSize: 11 }
// Day names keep a gap between them; the rest are left out when the chart is narrow.
const DAY_LABELS = { fontSize: 11, thin: { minGap: 12 } }
/** Keyboard focus on the chart shows our ring, not the browser's outline. */
const FOCUS =
  'rounded-md [&_:focus-visible]:rounded-md [&_:focus-visible]:outline-2 [&_:focus-visible]:outline-offset-2 [&_:focus-visible]:outline-ring'
const LINE = { stroke: 'var(--border)' }

export function Swatch({ color, className }: { color: string; className?: string }) {
  return <span style={{ background: color }} className={cn('size-2 shrink-0 rounded-[2px]', className)} />
}

/** A day's numbers, as every chart's tooltip shows them. */
function TooltipRows({
  title,
  lines,
  total,
}: {
  title: string
  lines: { key: string; label: string; color?: string; value: string }[]
  total?: { label: string; value: string }
}) {
  return (
    // A custom tooltip body comes without the library's card, so it draws our popover itself.
    <span className="flex min-w-36 flex-col gap-1 rounded-lg border bg-popover px-2.5 py-2 text-xs whitespace-nowrap text-popover-foreground shadow-md">
      <span className="font-medium">{title}</span>
      {lines.map((l) => (
        <span key={l.key} className="flex items-center gap-2 text-muted-foreground">
          {l.color && <Swatch color={l.color} />}
          <span className="flex-1">{l.label}</span>
          <span className="text-foreground tabular-nums">{l.value}</span>
        </span>
      ))}
      {total && (
        <span className={cn('flex justify-between gap-4 tabular-nums', lines.length > 0 && 'mt-0.5 border-t pt-1.5')}>
          <span className="text-muted-foreground">{total.label}</span>
          <span className="font-medium">{total.value}</span>
        </span>
      )}
    </span>
  )
}

type Segment = { row: string; series: string; value: number }

/**
 * Columns from one baseline, stacked when there are several series, at most 24px wide with rounded tops. Hovering a
 * column, or moving along with the arrow keys, shows its numbers.
 */
export function BarChart({
  rows,
  series,
  format = (n) => n.toLocaleString(),
  formatAxis = format,
  empty,
  label,
  height = 200,
  compact = false,
}: {
  rows: BarRow[]
  series: Series[]
  format?: (value: number) => string
  formatAxis?: (value: number) => string
  /** Shown over the empty plot when every value is zero. */
  empty: ReactNode
  label: string
  height?: number
  /** No axes: a small strip of bars, with only the first and last day named under it. */
  compact?: boolean
}) {
  const byKey = useMemo(() => new Map(rows.map((r) => [r.key, r])), [rows])
  const totals = rows.map((r) => series.reduce((sum, s) => sum + (r.values[s.key] ?? 0), 0))
  const isEmpty = totals.every((t) => t === 0)

  const definition = useMemo(() => {
    const segments: Segment[] = rows.flatMap((r) =>
      series.map((s) => ({ row: r.key, series: s.key, value: r.values[s.key] ?? 0 })),
    )
    const busiest = Math.max(...rows.map((r) => series.reduce((sum, s) => sum + (r.values[s.key] ?? 0), 0)), 0)
    // The strip has no axis to read, so its busiest day reaches the top.
    const max = compact ? busiest || 1 : niceMax(busiest)
    return defineChart({
      marks: [
        // The hovered or focused day's column, under its bars.
        crosshair({ x: { band: { radius: 4, fill: 'var(--muted)', fillOpacity: 0.7 } }, y: false }),
        barY(segments, {
          x: 'row',
          y: 'value',
          z: 'series',
          layout: stack({ order: series.map((s) => s.key) }),
          maxThickness: 24,
          radius: { end: compact ? 3 : 4 },
        }),
      ],
      scales: {
        x: {
          scale: () =>
            scaleBand<string>()
              .domain(rows.map((r) => r.key))
              .padding(compact ? 0.15 : 0.3),
          axis: {
            line: LINE,
            ticks: { size: 0, format: (key: string) => byKey.get(key)?.label ?? key },
            tickLabels: DAY_LABELS,
          },
        },
        y: {
          scale: scaleLinear().domain([0, max]),
          grid: LINE,
          axis: {
            line: false,
            ticks: { values: [0, max / 2, max], size: 0, format: formatAxis },
            tickLabels: TICK_LABELS,
          },
        },
      },
      color: { domain: series.map((s) => s.key), range: series.map((s) => s.color) },
      // The strip has no axes, gridlines or margins.
      guides: !compact,
      ...(compact && { margin: 0 }),
      focus: 'group-x',
      focusRing: false,
      maxFocusDistance: Number.POSITIVE_INFINITY,
      tooltip: { use: tooltip, anchor: 'group-center', placement: ['top', 'right', 'left', 'bottom'], motion: false },
    })
  }, [rows, series, byKey, formatAxis, compact])

  const first = rows[0]
  const last = rows.at(-1)
  return (
    <figure className="flex flex-col gap-1.5">
      <div className="relative text-muted-foreground">
        <Chart
          definition={definition}
          height={height}
          ariaLabel={label}
          className={FOCUS}
          renderTooltipBody={({ points }) => {
            const row = byKey.get(String(points[0]?.datum.row))
            if (!row) return null
            const total = series.reduce((sum, s) => sum + (row.values[s.key] ?? 0), 0)
            return (
              <TooltipRows
                title={row.title}
                lines={
                  series.length > 1
                    ? series.map((s) => ({
                        key: s.key,
                        label: s.label,
                        color: s.color,
                        value: format(row.values[s.key] ?? 0),
                      }))
                    : []
                }
                total={{ label: series.length > 1 ? 'Total' : (series[0]?.label ?? ''), value: format(total) }}
              />
            )
          }}
        />
        {isEmpty && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-[13px]">
            {empty}
          </div>
        )}
      </div>
      {compact && first && last && (
        <div aria-hidden="true" className="flex justify-between text-[11px] text-muted-foreground">
          <span>{first.label}</span>
          <span>{last.label}</span>
        </div>
      )}
    </figure>
  )
}

export function Legend({ series }: { series: Series[] }) {
  return (
    <ul className="flex flex-wrap gap-x-3.5 gap-y-1 text-xs text-muted-foreground">
      {series.map((s) => (
        <li key={s.key} className="flex items-center gap-1.5">
          <Swatch color={s.color} />
          {s.label}
        </li>
      ))}
    </ul>
  )
}

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
// One hue, light to dark; zero stays a neutral cell so "nothing" never reads as "a little".
const STEPS = ['bg-primary/15', 'bg-primary/35', 'bg-primary/55', 'bg-primary/75', 'bg-primary']
const hourLabel = (h: number) => (h === 0 ? '12a' : h < 12 ? `${h}a` : h === 12 ? '12p' : `${h - 12}p`)

/** Customer messages by weekday and hour, so you can see when to have someone online. */
export function HourHeatmap({ hours }: { hours: number[][] }) {
  const max = Math.max(...hours.flat(), 0)
  const step = (n: number) => STEPS[Math.min(STEPS.length - 1, Math.floor((n / max) * STEPS.length))]

  return (
    <div className="flex flex-col gap-3">
      <div className="no-scrollbar overflow-x-auto">
        <table className="w-full min-w-150 table-fixed border-separate border-spacing-0.75 text-[11px] text-muted-foreground">
          <caption className="sr-only">Customer messages by weekday and hour</caption>
          <thead>
            <tr>
              <th className="w-10" />
              {hours[0]?.map((_, h) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: the hour is the key
                <th key={h} scope="col" className="text-start font-normal">
                  {h % 3 === 0 ? hourLabel(h) : <span className="sr-only">{hourLabel(h)}</span>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {hours.map((row, d) => (
              <tr key={DAYS[d]}>
                <th scope="row" className="pe-1.5 text-start font-normal">
                  {DAYS[d]}
                </th>
                {row.map((n, h) => (
                  <td
                    // biome-ignore lint/suspicious/noArrayIndexKey: the hour is the key
                    key={h}
                    title={`${DAYS[d]} ${hourLabel(h)}: ${n} ${n === 1 ? 'message' : 'messages'}`}
                    className={cn('h-5 rounded-[3px]', n === 0 ? 'bg-muted' : step(n))}
                  >
                    <span className="sr-only">{n}</span>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex items-center justify-end gap-1 text-[11px] text-muted-foreground">
        Fewer
        <span className="size-3 rounded-[3px] bg-muted" />
        {STEPS.map((s) => (
          <span key={s} className={cn('size-3 rounded-[3px]', s)} />
        ))}
        More
      </div>
    </div>
  )
}

export type LinePoint = { key: string; label: string; title: string; value: number; before?: number }

/**
 * A line over days on one axis, with the period before as a dashed grey line when given, and the area under the
 * main line lightly filled. Hovering a day, or moving along with the arrow keys, shows both numbers.
 */
export function LineChart({
  points,
  label,
  valueLabel,
  beforeLabel,
  format = (n) => n.toLocaleString(),
  floor,
  height = 200,
}: {
  points: LinePoint[]
  label: string
  valueLabel: string
  beforeLabel?: string
  format?: (value: number) => string
  /** Start the axis here instead of 0, for totals that move little (followers). */
  floor?: number
  height?: number
}) {
  const byKey = useMemo(() => new Map(points.map((p) => [p.key, p])), [points])
  const definition = useMemo(() => {
    const low = floor ?? 0
    const values = points.flatMap((p) => [p.value, ...(p.before !== undefined ? [p.before] : [])])
    const max = low + niceMax(Math.max(...values, low + 1) - low)
    const before = points.filter((p) => p.before !== undefined)
    return defineChart({
      marks: [
        ...(before.length
          ? [
              lineY(before, {
                id: 'before',
                x: 'key',
                y: 'before',
                stroke: 'var(--muted-foreground)',
                strokeOpacity: 0.6,
                strokeWidth: 2,
                strokeDasharray: '4 3',
              }),
            ]
          : []),
        areaY(points, { x: 'key', y1: low, y2: 'value', fill: 'var(--primary)', fillOpacity: 0.08 }),
        lineY(points, { id: 'value', x: 'key', y: 'value', stroke: 'var(--primary)', strokeWidth: 2 }),
        crosshair({ x: { stroke: 'var(--foreground)', strokeOpacity: 0.2 }, y: false }),
      ],
      scales: {
        x: {
          scale: () => scalePoint<string>().domain(points.map((p) => p.key)),
          axis: {
            line: LINE,
            ticks: { size: 0, format: (key: string) => byKey.get(key)?.label ?? key },
            tickLabels: DAY_LABELS,
          },
        },
        y: {
          scale: scaleLinear().domain([low, max]),
          grid: LINE,
          axis: {
            line: false,
            ticks: { values: [low, (low + max) / 2, max], size: 0, format: (n: number) => format(Math.round(n)) },
            tickLabels: TICK_LABELS,
          },
        },
      },
      focus: 'group-x',
      maxFocusDistance: Number.POSITIVE_INFINITY,
      tooltip: { use: tooltip, placement: ['top', 'right', 'left', 'bottom'], motion: false },
    })
  }, [points, byKey, floor, format])

  return (
    <figure className="text-muted-foreground">
      <Chart
        definition={definition}
        height={height}
        ariaLabel={label}
        className={FOCUS}
        renderTooltipBody={({ points: focused }) => {
          const p = byKey.get(String(focused[0]?.datum.key))
          if (!p) return null
          return (
            <TooltipRows
              title={p.title}
              lines={[
                { key: 'value', label: valueLabel, value: format(p.value) },
                ...(p.before !== undefined
                  ? [{ key: 'before', label: beforeLabel ?? '', value: format(p.before) }]
                  : []),
              ]}
            />
          )
        }}
      />
    </figure>
  )
}
