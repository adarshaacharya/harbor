import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

export type Series = { key: string; label: string; className: string }
export type BarRow = { key: string; label: string; title: string; values: Record<string, number> }

/** 1, 2, 2.5 or 5 times a power of ten: a round top for the y-axis. */
function niceMax(value: number) {
  if (value <= 0) return 4
  const power = 10 ** Math.floor(Math.log10(value))
  const step = [1, 2, 2.5, 5, 10].find((s) => s * power >= value) ?? 10
  return step * power
}

const LABEL_COUNT = 7

/**
 * Columns from one baseline, stacked when there are several series. Bars stay at most 24px wide with a
 * 2px gap between segments; hovering or focusing a column shows its numbers.
 */
export function BarChart({
  rows,
  series,
  format = (n) => n.toLocaleString(),
  formatAxis = format,
  empty,
  label,
}: {
  rows: BarRow[]
  series: Series[]
  format?: (value: number) => string
  formatAxis?: (value: number) => string
  /** Shown over the empty plot when every value is zero. */
  empty: ReactNode
  label: string
}) {
  const totals = rows.map((r) => series.reduce((sum, s) => sum + (r.values[s.key] ?? 0), 0))
  const max = niceMax(Math.max(...totals, 0))
  const ticks = [max, max / 2, 0]
  const every = Math.max(1, Math.ceil(rows.length / LABEL_COUNT))
  const isEmpty = totals.every((t) => t === 0)

  return (
    <figure aria-label={label} className="flex flex-col gap-2">
      <div className="flex h-44 gap-2 md:h-52">
        <div className="flex w-12 shrink-0 flex-col justify-between pb-0 text-end text-[11px] text-muted-foreground tabular-nums">
          {ticks.map((t) => (
            <span key={t} className="-my-1.5 leading-3">
              {formatAxis(t)}
            </span>
          ))}
        </div>
        <div className="relative flex min-w-0 flex-1">
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 flex flex-col justify-between">
            {ticks.map((t) => (
              <span key={t} className={cn('h-px', t === 0 ? 'bg-border' : 'bg-border/60')} />
            ))}
          </div>
          {isEmpty && (
            <div className="absolute inset-0 flex items-center justify-center text-[13px] text-muted-foreground">
              {empty}
            </div>
          )}
          <div className="relative flex flex-1 items-end">
            {rows.map((row, i) => {
              const total = totals[i] ?? 0
              const edge = i < rows.length / 5 ? 'start' : i > (rows.length * 4) / 5 ? 'end' : 'center'
              return (
                <button
                  type="button"
                  key={row.key}
                  aria-label={`${row.title}: ${format(total)}`}
                  className="group relative flex h-full min-w-0 flex-1 cursor-default items-end justify-center rounded-sm outline-none hover:bg-muted/70 focus-visible:bg-muted/70"
                >
                  {total > 0 && (
                    <span
                      style={{ height: `${(total / max) * 100}%` }}
                      className="flex w-[70%] max-w-6 min-w-0.5 flex-col-reverse gap-0.5 overflow-hidden rounded-t-[4px]"
                    >
                      {series.map((s) => {
                        const value = row.values[s.key] ?? 0
                        return value > 0 ? (
                          <span
                            key={s.key}
                            style={{ flexGrow: value }}
                            className={cn('min-h-0.5 basis-0', s.className)}
                          />
                        ) : null
                      })}
                    </span>
                  )}
                  <span
                    role="tooltip"
                    className={cn(
                      'pointer-events-none absolute bottom-full z-10 mb-1 hidden min-w-36 flex-col whitespace-nowrap gap-1 rounded-lg border bg-popover px-2.5 py-2 text-xs text-popover-foreground shadow-md group-hover:flex group-focus-visible:flex',
                      edge === 'start' && 'start-0',
                      edge === 'end' && 'end-0',
                      edge === 'center' && 'start-1/2 -translate-x-1/2',
                    )}
                  >
                    <span className="font-medium">{row.title}</span>
                    {series.length > 1 &&
                      series.map((s) => (
                        <span key={s.key} className="flex items-center gap-2 text-muted-foreground">
                          <span className={cn('size-2 rounded-[2px]', s.className)} />
                          <span className="flex-1">{s.label}</span>
                          <span className="text-foreground tabular-nums">{format(row.values[s.key] ?? 0)}</span>
                        </span>
                      ))}
                    <span
                      className={cn(
                        'flex justify-between gap-4 tabular-nums',
                        series.length > 1 && 'mt-0.5 border-t pt-1.5',
                      )}
                    >
                      <span className="text-muted-foreground">{series.length > 1 ? 'Total' : series[0]?.label}</span>
                      <span className="font-medium">{format(total)}</span>
                    </span>
                  </span>
                </button>
              )
            })}
          </div>
        </div>
      </div>
      <div aria-hidden="true" className="flex gap-2 ps-14 text-[11px] text-muted-foreground">
        <div className="relative h-3 flex-1">
          {rows.map((row, i) =>
            i % every === 0 ? (
              <span
                key={row.key}
                style={{ insetInlineStart: `${((i + 0.5) / rows.length) * 100}%` }}
                className={cn('absolute -translate-x-1/2 whitespace-nowrap', (i / every) % 2 === 1 && 'max-md:hidden')}
              >
                {row.label}
              </span>
            ) : null,
          )}
        </div>
      </div>
    </figure>
  )
}

export function Legend({ series }: { series: Series[] }) {
  return (
    <ul className="flex flex-wrap gap-x-3.5 gap-y-1 text-xs text-muted-foreground">
      {series.map((s) => (
        <li key={s.key} className="flex items-center gap-1.5">
          <span className={cn('size-2 rounded-[2px]', s.className)} />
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
