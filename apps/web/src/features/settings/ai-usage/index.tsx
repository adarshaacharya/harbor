import {
  AI_USAGE_SOURCES,
  type AiMonthStatus,
  type AiUsageModel,
  type AiUsageReport,
  type AiUsageSource,
  formatUsd,
  USAGE_RANGES,
  type UsageRange,
} from '@harbor/shared'
import { useQuery } from '@tanstack/react-query'
import { getRouteApi } from '@tanstack/react-router'
import { addMonths, format, parseISO, startOfMonth } from 'date-fns'
import { ChevronRight, CirclePause, TriangleAlert } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { StatStrip } from '@/components/data/stat-strip'
import { ViewTabs } from '@/components/data/view-tabs'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { BarChart, type BarRow, Legend, type Series } from '@/features/reports/charts'
import { aiUsageQuery } from '@/lib/api'
import { cn } from '@/lib/utils'
import { LimitDialog } from './limit-dialog'
import { PriceDialog } from './price-dialog'

const route = getRouteApi('/_authenticated/settings/ai-model')

// Slots 1–6 of the dataviz categorical palette, stacked in this order (neighbours checked for colour-blind
// readers in both themes).
export const SOURCE_COLOR: Record<AiUsageSource, string> = {
  chat: 'bg-[#2a78d6] dark:bg-[#3987e5]',
  follow_up: 'bg-[#eb6834] dark:bg-[#d95926]',
  routine: 'bg-[#1baf7a] dark:bg-[#199e70]',
  assistant: 'bg-[#eda100] dark:bg-[#c98500]',
  job: 'bg-[#7c5cd6] dark:bg-[#8b6ce0]',
  helpers: 'bg-[#e87ba4] dark:bg-[#d55181]',
  search: 'bg-[#008300]',
  trends: 'bg-[#5b6b7a] dark:bg-[#8696a5]',
}

const RANGE_LABEL: Record<UsageRange, string> = { month: 'This month', 'last-month': 'Last month', '30d': '30 days' }

const compact = (n: number) => new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n)
/** Axis labels: "$12", "$0.25", "$0.005". */
const axisUsd = (n: number) => (n === 0 ? '$0' : n >= 1 ? `$${compact(n)}` : `$${n.toFixed(n < 0.01 ? 3 : 2)}`)
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`
/** "12 min", "1.5 h", "40 s". */
const minutes = (seconds: number) =>
  seconds < 60
    ? `${Math.round(seconds)} s`
    : seconds < 5400
      ? `${Math.round(seconds / 60)} min`
      : `${compact(seconds / 3600)} h`
/** Speech-to-text billed by audio length, not tokens: its price comes from the list, not per million tokens. */
const byDuration = (m: AiUsageModel) => m.audioSeconds > 0 && m.inputTokens + m.outputTokens === 0
const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0)

/** When this month's pause ends: the first of next month. */
const resetDay = () => format(startOfMonth(addMonths(new Date(), 1)), 'd MMM')

/** The AI model page's Usage tab, for owners and admins: spend, the monthly limit, and where the money went. */
export function AiUsage() {
  const range = route.useSearch().range ?? 'month'
  const navigate = route.useNavigate()
  const { data, isError, error } = useQuery(aiUsageQuery(range))
  const [editingLimit, setEditingLimit] = useState(false)
  const [pricing, setPricing] = useState<AiUsageModel | null>(null)

  return (
    <>
      {isError ? (
        <p className="rounded-[10px] border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive">
          Could not load AI usage: {error.message}
        </p>
      ) : !data ? (
        <div className="flex flex-col gap-4">
          <Skeleton className="h-36 rounded-xl" />
          <Skeleton className="h-72 rounded-xl" />
          <Skeleton className="h-48 rounded-xl" />
        </div>
      ) : (
        <>
          <MonthCard month={data.month} onEdit={() => setEditingLimit(true)} />
          <UsageStats data={data} />
          {data.total.unpricedCalls > 0 && (
            <p className="flex gap-2 rounded-[10px] bg-warning/10 px-3 py-2.5 text-warning-foreground">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" />
              <span className="text-pretty">
                {plural(data.total.unpricedCalls, 'AI call')} used a model without a known price, so{' '}
                {data.total.unpricedCalls === 1 ? 'it counts' : 'they count'} as $0. Set its price under Models.
              </span>
            </p>
          )}
          <SpendPanel
            data={data}
            onRange={(next) =>
              void navigate({
                search: (prev) => ({ ...prev, range: next === 'month' ? undefined : next }),
                replace: true,
              })
            }
          />
          <SourcesPanel data={data} />
          <ModelsPanel models={data.models} onPrice={setPricing} />
        </>
      )}
      <LimitDialog month={editingLimit ? (data?.month ?? null) : null} onClose={() => setEditingLimit(false)} />
      <PriceDialog model={pricing} onClose={() => setPricing(null)} />
    </>
  )
}

function Panel({
  title,
  description,
  action,
  children,
}: {
  title: string
  description?: ReactNode
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="flex min-w-0 flex-col gap-4 rounded-xl border p-4 md:p-5">
      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="flex flex-col gap-0.5">
          <h3 className="text-sm font-semibold text-foreground">{title}</h3>
          {description && <p className="text-xs text-muted-foreground tabular-nums">{description}</p>}
        </div>
        {action}
      </header>
      {children}
    </section>
  )
}

/** "At the limit…": what happens when this month's spend reaches it. */
function atLimitLine(month: AiMonthStatus) {
  if (month.atLimit === 'warn') return 'At the limit you’re told, and nothing pauses.'
  const replies =
    month.limitReplies === 'handover' ? 'new customer chats go to your team' : 'the AI keeps answering customers'
  return `At the limit, routines, follow-ups and memory pause until ${resetDay()}, and ${replies}.`
}

/** This month against the limit: the one number owners check most, like a provider's billing page. */
function MonthCard({ month, onEdit }: { month: AiMonthStatus; onEdit: () => void }) {
  const { spent, limit, forecast, paused } = month
  const share = limit ? spent / limit : 0
  const fill = share >= 1 ? 'bg-destructive' : share >= 0.8 ? 'bg-warning' : 'bg-primary'
  const overPace = limit !== null && forecast !== null && forecast > limit && share < 1

  return (
    <section className="flex flex-col gap-4 rounded-xl border p-4 md:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1.5">
          <span className="text-xs text-muted-foreground">Spent this month</span>
          <span className="flex flex-wrap items-baseline gap-x-2">
            <span className="text-[28px] leading-none font-semibold tracking-[-0.02em] text-foreground tabular-nums">
              {formatUsd(spent)}
            </span>
            {limit !== null && <span className="text-muted-foreground tabular-nums">of {formatUsd(limit)} limit</span>}
          </span>
        </div>
        <Button size="sm" variant="outline" onClick={onEdit}>
          {limit === null ? 'Set a limit' : 'Edit limit'}
        </Button>
      </div>

      {limit !== null && (
        <div className="flex flex-col gap-1.5">
          <div aria-hidden="true" className="relative h-2 overflow-hidden rounded-full bg-muted">
            <div
              style={{ width: `${Math.min(100, share * 100)}%` }}
              className={cn('h-full rounded-full transition-[width] duration-500', fill)}
            />
            {/* Where the 50% and 80% alerts go off. */}
            {[50, 80].map((level) => (
              <span
                key={level}
                aria-hidden="true"
                style={{ insetInlineStart: `${level}%` }}
                className="absolute inset-y-0 w-0.5 bg-background"
              />
            ))}
          </div>
          <div className="flex flex-wrap justify-between gap-x-4 text-xs text-muted-foreground tabular-nums">
            <span>{pct(spent, limit)}% used</span>
            {forecast !== null && (
              <span className={cn(overPace && 'font-medium text-warning-foreground')}>
                On pace for about {formatUsd(forecast)}
              </span>
            )}
          </div>
        </div>
      )}

      {paused ? (
        <p className="flex gap-2 rounded-[10px] bg-destructive/8 px-3 py-2.5 text-destructive">
          <CirclePause className="mt-0.5 size-4 shrink-0" />
          <span className="text-pretty">
            Limit reached. Routines, follow-ups and memory are paused until {resetDay()}, or until you raise the limit.
            {month.limitReplies === 'handover' && ' New customer chats go to your team.'}
          </span>
        </p>
      ) : (
        <p className="text-xs text-pretty text-muted-foreground">
          {limit === null
            ? `No monthly limit.${forecast !== null ? ` On pace for about ${formatUsd(forecast)} this month.` : ''} Set one to hear at 50%, 80% and 100%, and to pause the extras when it’s reached.`
            : atLimitLine(month)}
        </p>
      )}
    </section>
  )
}

/** The chart's other colours, for models (in order of spend); the rest are "Other". */
const MODEL_COLOR = [
  'bg-[#2a78d6] dark:bg-[#3987e5]',
  'bg-[#eb6834] dark:bg-[#d95926]',
  'bg-[#1baf7a] dark:bg-[#199e70]',
  'bg-[#eda100] dark:bg-[#c98500]',
  'bg-[#7c5cd6] dark:bg-[#8b6ce0]',
]
const OTHER_COLOR = 'bg-muted-foreground/40'

type SpendView = 'source' | 'model'

/** The day's spend by what it was for, or by model (the five that cost most in the range, then "Other"). */
function spendSeries(data: AiUsageReport, view: SpendView): { series: Series[]; rows: BarRow[] } {
  const rowOf = (d: AiUsageReport['daily'][number], values: Record<string, number>): BarRow => ({
    key: d.date,
    label: format(parseISO(d.date), 'd MMM'),
    title: format(parseISO(d.date), 'EEEE, d MMM'),
    values,
  })
  if (view === 'source') {
    const present = new Set(data.sources.map((s) => s.source))
    return {
      series: (Object.keys(AI_USAGE_SOURCES) as AiUsageSource[])
        .filter((s) => present.has(s))
        .map((s) => ({ key: s, label: AI_USAGE_SOURCES[s], className: SOURCE_COLOR[s] })),
      rows: data.daily.map((d) => rowOf(d, d.sources)),
    }
  }
  const spent = new Map<string, number>()
  for (const d of data.daily) for (const [m, c] of Object.entries(d.models)) spent.set(m, (spent.get(m) ?? 0) + c)
  const ranked = [...spent]
    .filter(([, c]) => c > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([m]) => m)
  const top = ranked.slice(0, MODEL_COLOR.length)
  const series: Series[] = top.map((m, i) => ({
    key: m,
    label: m.slice(m.indexOf('/') + 1),
    className: MODEL_COLOR[i] as string,
  }))
  if (ranked.length > top.length) series.push({ key: 'other', label: 'Other', className: OTHER_COLOR })
  return {
    series,
    rows: data.daily.map((d) => {
      const values: Record<string, number> = {}
      for (const [m, c] of Object.entries(d.models)) {
        const key = top.includes(m) ? m : 'other'
        values[key] = (values[key] ?? 0) + c
      }
      return rowOf(d, values)
    }),
  }
}

function SpendPanel({ data, onRange }: { data: AiUsageReport; onRange: (range: UsageRange) => void }) {
  const [view, setView] = useState<SpendView>('source')
  const { series, rows } = spendSeries(data, view)
  return (
    <Panel
      title="Spend by day"
      description={RANGE_LABEL[data.range]}
      action={
        <ViewTabs
          label="Time range"
          value={data.range}
          onChange={onRange}
          tabs={USAGE_RANGES.map((r) => ({ value: r, label: RANGE_LABEL[r] }))}
        />
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <ViewTabs
          label="Split by"
          value={view}
          onChange={setView}
          tabs={[
            { value: 'source', label: 'By what it was for' },
            { value: 'model', label: 'By model' },
          ]}
        />
      </div>
      {series.length > 1 && <Legend series={series} />}
      <BarChart
        label={view === 'source' ? 'AI spend per day by what it was for' : 'AI spend per day by model'}
        rows={rows}
        series={series.length ? series : [{ key: 'none', label: 'Spend', className: 'bg-primary' }]}
        format={formatUsd}
        formatAxis={axisUsd}
        empty="No AI calls in this range"
      />
    </Panel>
  )
}

/** A day-by-day line under a headline number: its shape, not its values. */
function Sparkline({ values }: { values: number[] }) {
  const max = Math.max(...values, 0)
  if (values.length < 2 || max === 0) return null
  const points = values.map((v, i) => `${(i / (values.length - 1)) * 64},${22 - (v / max) * 20}`).join(' ')
  return (
    <svg aria-hidden="true" viewBox="0 0 64 24" className="h-6 w-16 shrink-0 overflow-visible text-muted-foreground">
      <polyline points={points} fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinejoin="round" />
    </svg>
  )
}

/** The range in four numbers: spend, calls, how much prompt text was reused at a discount, and cost per call. */
function UsageStats({ data }: { data: AiUsageReport }) {
  const { total, daily } = data
  const reused = (cached: number, input: number) => (input > 0 ? cached / input : 0)
  return (
    <StatStrip
      className="mx-0 mt-0 md:mx-0"
      stats={[
        {
          label: 'Spend',
          value: formatUsd(total.cost),
          hint: RANGE_LABEL[data.range],
          chart: <Sparkline values={daily.map((d) => Object.values(d.sources).reduce((a, b) => a + (b ?? 0), 0))} />,
        },
        {
          label: 'AI calls',
          value: total.calls.toLocaleString(),
          hint: `${compact(total.inputTokens + total.outputTokens)} tokens`,
          chart: <Sparkline values={daily.map((d) => d.calls)} />,
        },
        {
          label: 'Reused prompt',
          value: `${Math.round(reused(total.cachedTokens, total.inputTokens) * 100)}%`,
          hint: 'Billed at a lower price',
          chart: <Sparkline values={daily.map((d) => reused(d.cachedTokens, d.inputTokens))} />,
        },
        {
          label: 'Per call',
          value: formatUsd(total.calls ? total.cost / total.calls : 0),
          hint: 'On average',
        },
      ]}
    />
  )
}

/**
 * Where the money went, at a glance: the three biggest costs (a category's own lines, like "Guardrail checks" or a
 * teammate, else the category) and the busiest day.
 */
function SpendSummary({ data }: { data: AiUsageReport }) {
  type Line = { key: string; label: string; of: string | null; source: AiUsageSource; cost: number }
  const lines = data.sources.flatMap((s): Line[] =>
    s.items.length > 0
      ? s.items.map((item) => ({
          key: `${s.source}:${item.key}`,
          label: item.label,
          of: s.label,
          source: s.source,
          cost: item.cost,
        }))
      : [{ key: s.source, label: s.label, of: null, source: s.source, cost: s.cost }],
  )
  const top = lines
    .filter((l) => l.cost > 0)
    .sort((a, b) => b.cost - a.cost)
    .slice(0, 3)
  const busiest = data.daily
    .map((d) => ({ date: d.date, cost: Object.values(d.sources).reduce((sum, v) => sum + (v ?? 0), 0) }))
    .sort((a, b) => b.cost - a.cost)[0]
  if (top.length === 0) return null
  return (
    <div className="mb-3 flex flex-col gap-2 rounded-lg bg-muted/50 p-3">
      <p className="text-xs font-medium text-muted-foreground">Biggest costs</p>
      <ol className="flex flex-col gap-1.5">
        {top.map((l) => (
          <li key={l.key} className="flex items-center gap-2">
            <span className={cn('size-2.5 shrink-0 rounded-[3px]', SOURCE_COLOR[l.source])} />
            <span className="min-w-0 flex-1 truncate text-foreground">
              {l.label}
              {l.of && <span className="text-muted-foreground"> · {l.of}</span>}
            </span>
            <span className="font-medium text-foreground tabular-nums">{formatUsd(l.cost)}</span>
            <span className="w-9 text-end text-xs text-muted-foreground tabular-nums">
              {pct(l.cost, data.total.cost)}%
            </span>
          </li>
        ))}
      </ol>
      {busiest && busiest.cost > 0 && (
        <p className="text-xs text-muted-foreground">
          Busiest day: {format(parseISO(busiest.date), 'd MMM')}, {formatUsd(busiest.cost)}
        </p>
      )}
    </div>
  )
}

function SourcesPanel({ data }: { data: AiUsageReport }) {
  const [open, setOpen] = useState<AiUsageSource | null>(null)
  return (
    <Panel title="What it was spent on" description={RANGE_LABEL[data.range]}>
      {data.sources.length === 0 ? (
        <p className="text-muted-foreground">No AI calls in this range.</p>
      ) : (
        <>
          <SpendSummary data={data} />
          <ul className="flex flex-col gap-1">
            {data.sources.map((s) => {
              const expandable = s.items.length > 0
              const expanded = open === s.source
              const share = pct(s.cost, data.total.cost)
              return (
                <li key={s.source} className="flex flex-col">
                  <button
                    type="button"
                    disabled={!expandable}
                    aria-expanded={expandable ? expanded : undefined}
                    onClick={() => setOpen(expanded ? null : s.source)}
                    className="-mx-2 flex flex-col gap-1.5 rounded-lg px-2 py-2 text-start transition-colors enabled:hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:outline-none"
                  >
                    <span className="flex items-center gap-2">
                      <span className={cn('size-2.5 shrink-0 rounded-[3px]', SOURCE_COLOR[s.source])} />
                      <span className="flex-1 truncate font-medium text-foreground">{s.label}</span>
                      <span className="font-medium text-foreground tabular-nums">{formatUsd(s.cost)}</span>
                      <span className="w-9 text-end text-xs text-muted-foreground tabular-nums">{share}%</span>
                      <ChevronRight
                        className={cn(
                          'size-3.5 shrink-0 text-muted-foreground transition-transform',
                          expanded && 'rotate-90',
                          !expandable && 'invisible',
                        )}
                      />
                    </span>
                    <span className="h-1.5 overflow-hidden rounded-full bg-muted">
                      <span
                        style={{ width: `${share}%` }}
                        className={cn('block h-full rounded-full', SOURCE_COLOR[s.source])}
                      />
                    </span>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {plural(s.calls, 'call')} · {compact(s.tokens)} tokens
                    </span>
                  </button>
                  {expanded && (
                    <ul className="mb-2 ms-1 flex flex-col border-s ps-3.5">
                      {s.items.map((item) => (
                        <li key={item.key} className="flex items-baseline gap-3 py-1.5">
                          <span className="min-w-0 flex-1 truncate text-foreground">{item.label}</span>
                          <span className="text-xs text-muted-foreground tabular-nums">
                            {plural(item.calls, 'call')}
                          </span>
                          <span className="w-16 text-end text-foreground tabular-nums">{formatUsd(item.cost)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              )
            })}
          </ul>
        </>
      )}
    </Panel>
  )
}

function ModelsPanel({ models, onPrice }: { models: AiUsageModel[]; onPrice: (model: AiUsageModel) => void }) {
  return (
    <Panel title="Models" description="Prices are per million tokens">
      {models.length === 0 ? (
        <p className="text-muted-foreground">No AI calls in this range.</p>
      ) : (
        <div className="no-scrollbar -mx-4 overflow-x-auto px-4 md:-mx-5 md:px-5">
          <table className="w-full min-w-120 text-[13px]">
            <thead className="text-xs text-muted-foreground">
              <tr>
                <th className="pb-2 text-start font-normal">Model</th>
                <th className="pb-2 ps-3 text-end font-normal">Calls</th>
                <th className="pb-2 ps-3 text-end font-normal">Used</th>
                <th className="pb-2 ps-3 text-end font-normal">Cost</th>
                <th className="pb-2 ps-3 text-end font-normal">Price</th>
              </tr>
            </thead>
            <tbody>
              {models.map((m) => (
                <tr key={`${m.provider}/${m.model}`} className="border-t">
                  <td className="py-2.5">
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate font-medium text-foreground">{m.model}</span>
                      <span className="text-xs text-muted-foreground">{m.provider}</span>
                    </span>
                  </td>
                  <td className="py-2.5 ps-3 text-end tabular-nums">{m.calls.toLocaleString()}</td>
                  <td className="py-2.5 ps-3 text-end whitespace-nowrap tabular-nums">
                    {byDuration(m)
                      ? `${minutes(m.audioSeconds)} audio`
                      : `${compact(m.inputTokens)} in / ${compact(m.outputTokens)} out`}
                  </td>
                  <td className="py-2.5 ps-3 text-end font-medium text-foreground tabular-nums">
                    {m.cost === null ? '—' : formatUsd(m.cost)}
                  </td>
                  <td className="py-2.5 ps-3 text-end">
                    {byDuration(m) ? (
                      <span className="text-xs text-muted-foreground">Price list</span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onPrice(m)}
                        className={cn(
                          'rounded-sm text-xs whitespace-nowrap tabular-nums hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                          m.price
                            ? 'text-foreground'
                            : m.unpriced > 0
                              ? 'font-medium text-warning-foreground'
                              : 'text-muted-foreground',
                        )}
                      >
                        {m.price
                          ? `$${m.price.input} / $${m.price.output}`
                          : m.unpriced > 0
                            ? 'Set price'
                            : 'Price list'}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  )
}
