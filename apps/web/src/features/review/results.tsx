import { type AiResults, formatMoney, type InspectorReport, LOST_REASON_LABELS } from '@harbor/shared'
import { useQuery } from '@tanstack/react-query'
import { format, parseISO } from 'date-fns'
import { type Stat, StatStrip } from '@/components/data/stat-strip'
import { Skeleton } from '@/components/ui/skeleton'
import { Panel } from '@/features/reports'
import { BarChart, type BarRow, Legend, type Series } from '@/features/reports/charts'
import { aiResultsQuery, inspectorQuery } from '@/lib/api'
import { cn } from '@/lib/utils'
import { ProductSearch } from './search'

const pct = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : null)
const show = (n: number | null) => (n === null ? '–' : `${n}%`)

/**
 * How the AI is doing, from the shop's own data (Manifest's case-study numbers): solved alone and the orders it took
 * this month, how many checked chats were right, then by month (solved alone, shoppers who bought), why shoppers
 * didn't buy, product search, and by agent, skill and topic.
 */
export function ResultsTab({ days }: { days: 7 | 30 }) {
  const { data } = useQuery(aiResultsQuery)
  const { data: report } = useQuery(inspectorQuery(days))
  if (!data) return <Skeleton className="mx-4 mt-4 h-80 rounded-[10px] md:mx-6" />
  const now = data.months.at(-1)
  const before = data.months.at(-2)
  const solved = now ? pct(now.chats - now.handed, now.chats) : null
  const solvedBefore = before ? pct(before.chats - before.handed, before.chats) : null
  const right = report ? pct(report.right, report.checked) : null
  const stats: Stat[] = [
    {
      label: 'Solved alone',
      value: show(solved),
      hint: solvedBefore !== null ? `${solvedBefore}% last month` : 'This month',
    },
    {
      label: 'Orders from the AI',
      value: (now?.orders ?? 0).toLocaleString('en'),
      hint: formatMoney(now?.sales ?? 0, data.currency),
    },
    {
      label: 'Right answers',
      value: show(right),
      aside: report?.checked ? `${report.right} of ${report.checked}` : undefined,
      hint: `Last ${days} days`,
      tone: right !== null && right < 90 ? 'danger' : undefined,
    },
  ]
  const month = (m: AiResults['months'][number]) => format(parseISO(m.month), 'MMM')
  const solvedSeries: Series[] = [
    { key: 'alone', label: 'Alone', color: 'var(--ai)' },
    { key: 'handed', label: 'Handed over', color: 'color-mix(in oklab, var(--muted-foreground) 30%, transparent)' },
  ]
  const solvedRows: BarRow[] = data.months.map((m) => ({
    key: m.month,
    label: month(m),
    title: `${format(parseISO(m.month), 'MMMM')} · ${show(pct(m.chats - m.handed, m.chats))} alone`,
    values: { alone: m.chats - m.handed, handed: m.handed },
  }))
  const shoppers = data.months.some((m) => m.shoppers > 0)
  const boughtRows: BarRow[] = data.months.map((m) => ({
    key: m.month,
    label: month(m),
    title: `${format(parseISO(m.month), 'MMMM')} · ${m.bought} of ${m.shoppers} · ${formatMoney(m.kept, data.currency)} after returns`,
    values: { bought: pct(m.bought, m.shoppers) ?? 0 },
  }))
  return (
    <div className="flex flex-col gap-6 pb-12">
      <div className="flex flex-col gap-4">
        <StatStrip stats={stats} />
        <div className={cn('grid gap-4 px-4 md:px-6', shoppers && '@5xl/reports:grid-cols-2')}>
          <Panel title="Solved alone, by month" action={<Legend series={solvedSeries} />}>
            <BarChart rows={solvedRows} series={solvedSeries} empty="No chats yet" label="Solved alone" />
          </Panel>
          {shoppers && (
            <Panel title="Shoppers who bought, by month">
              <BarChart
                rows={boughtRows}
                series={[{ key: 'bought', label: 'Bought', color: 'var(--ai)' }]}
                format={(n) => `${n}%`}
                empty="No shoppers yet"
                label="Shoppers who bought"
              />
            </Panel>
          )}
        </div>
        {data.lost.length > 0 && <Lost lost={data.lost} />}
        {data.website && <Website website={data.website} />}
      </div>
      <ProductSearch />
      {report && <Breakdowns report={report} />}
    </div>
  )
}

/** Right answers by agent and by skill, and what customers asked about; each only when it has something. */
function Breakdowns({ report: r }: { report: InspectorReport }) {
  if (!r.byAgent.length && !r.bySkill.length && !r.themes.length) return null
  return (
    <div className="grid gap-8 px-4 md:px-6 lg:grid-cols-3">
      {r.byAgent.length > 0 && (
        <Bars
          title="By agent"
          rows={r.byAgent.map((a) => ({ id: a.key, label: a.name, right: a.right, all: a.checked }))}
        />
      )}
      {r.bySkill.length > 0 && (
        <Bars
          title="By skill"
          rows={r.bySkill.map((k) => ({ id: k.id, label: k.name, right: k.right, all: k.chats }))}
        />
      )}
      {r.themes.length > 0 && (
        <section className="flex flex-col gap-2.5">
          <h2 className="font-semibold text-foreground">What customers asked about</h2>
          <ul className="flex flex-col gap-1.5">
            {r.themes.map((t) => (
              <li key={t.title} className="flex items-center justify-between gap-3">
                <span className="truncate text-foreground">{t.title}</span>
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{t.chats} chats</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

/** Right answers out of the chats checked, as bars: one per agent or skill. */
function Bars({ title, rows }: { title: string; rows: { id: string; label: string; right: number; all: number }[] }) {
  return (
    <section className="flex flex-col gap-2.5">
      <h2 className="font-semibold text-foreground">{title}</h2>
      <ul className="flex flex-col gap-2.5">
        {rows.map((row) => {
          const p = pct(row.right, row.all) ?? 0
          return (
            <li key={row.id} className="flex flex-col gap-1">
              <span className="flex items-baseline justify-between gap-3">
                <span className="truncate text-foreground">{row.label}</span>
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                  {p}% · {row.all} chats
                </span>
              </span>
              <span className="h-1.5 overflow-hidden rounded-full bg-muted">
                <span
                  className={cn('block h-full rounded-full', p < 90 ? 'bg-destructive/70' : 'bg-success')}
                  style={{ width: `${p}%` }}
                />
              </span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/** Why shoppers didn't buy in the last 30 days, most first, with the latest note on each. */
function Lost({ lost }: { lost: AiResults['lost'] }) {
  return (
    <div className="px-4 md:px-6">
      <Panel title="Why shoppers didn’t buy" description="Last 30 days">
        <ul className="flex flex-col gap-1.5">
          {lost.map((l) => (
            <li key={l.reason} className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 truncate">
                <span className="text-foreground">{LOST_REASON_LABELS[l.reason]}</span>
                {l.note && <span className="text-muted-foreground"> · {l.note}</span>}
              </span>
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                {l.chats} {l.chats === 1 ? 'chat' : 'chats'}
              </span>
            </li>
          ))}
        </ul>
      </Panel>
    </div>
  )
}

/** Visitors who chatted with the AI against those who didn't, on the shop's own website (last 30 days). */
function Website({ website: w }: { website: NonNullable<AiResults['website']> }) {
  const not = w.visitors - w.chatted
  const pair = (label: string, a: number | null, b: number | null) => (
    <div className="flex flex-col gap-2">
      <span className="text-muted-foreground">{label}</span>
      <div className="flex items-end gap-6">
        {[
          ['Chatted', a, 'bg-ai'],
          ['Didn’t', b, 'bg-muted-foreground/30'],
        ].map(([name, v, color]) => (
          <span key={String(name)} className="flex flex-col items-start gap-1">
            <span className="text-lg font-semibold text-foreground tabular-nums">{v === null ? '–' : `${v}%`}</span>
            <span className={`block h-1.5 w-16 rounded-full ${color}`} />
            <span className="text-xs text-muted-foreground">{name}</span>
          </span>
        ))}
      </div>
    </div>
  )
  return (
    <div className="px-4 md:px-6">
      <Panel
        title="Website: chatted with the AI vs didn’t"
        description={`${w.visitors.toLocaleString('en')} visitors in 30 days, ${w.chatted.toLocaleString('en')} chatted`}
      >
        <fieldset aria-label="Chatted vs didn't" className="flex flex-wrap gap-12">
          {pair('Bought', pct(w.boughtChatted, w.chatted), pct(w.boughtNot, not))}
          {w.cartChatted !== null && pair('Added to cart', pct(w.cartChatted, w.chatted), pct(w.cartNot ?? 0, not))}
        </fieldset>
      </Panel>
    </div>
  )
}
