import { type AiResults, formatMoney } from '@harbor/shared'
import { useQuery } from '@tanstack/react-query'
import { format, parseISO } from 'date-fns'
import { type Stat, StatStrip } from '@/components/data/stat-strip'
import { Skeleton } from '@/components/ui/skeleton'
import { Panel } from '@/features/reports'
import { BarChart, type BarRow, Legend, type Series } from '@/features/reports/charts'
import { aiResultsQuery } from '@/lib/api'

const pct = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : null)
const show = (n: number | null) => (n === null ? '–' : `${n}%`)

/**
 * What the AI did on its own (Manifest's case-study numbers, from the shop's own data): solved with no person by
 * month, the orders it took, product chats that ended in an order, how its chats were checked, and, once there are
 * some, ratings and the website's chatted-vs-didn't numbers. What customers ask about is on the Chats tab.
 */
export function ResultsTab() {
  const { data } = useQuery(aiResultsQuery)
  if (!data) return <Skeleton className="mx-4 h-80 rounded-[10px] md:mx-7" />
  const now = data.months.at(-1)
  const before = data.months.at(-2)
  const solved = now ? pct(now.chats - now.handed, now.chats) : null
  const solvedBefore = before ? pct(before.chats - before.handed, before.chats) : null
  const money = (n: number) => formatMoney(n, data.currency)
  const stats: Stat[] = [
    {
      label: 'Solved with no person',
      value: show(solved),
      hint:
        solved !== null && solvedBefore !== null
          ? `${solved >= solvedBefore ? '+' : ''}${solved - solvedBefore} pts on last month`
          : 'This month',
    },
    { label: 'Orders the AI took', value: (now?.orders ?? 0).toLocaleString('en'), hint: money(now?.sales ?? 0) },
    ...(data.rated
      ? [
          {
            label: 'Rated helpful',
            value: show(pct(data.rated.helpful, data.rated.total)),
            hint: `of ${data.rated.total} ratings`,
          } satisfies Stat,
        ]
      : []),
    {
      label: 'Flagged',
      value: show(now ? pct(now.flagged, now.checked) : null),
      hint: now?.checked ? `of ${now.checked} chats checked` : 'none checked yet',
    },
  ]
  const month = (m: AiResults['months'][number]) => format(parseISO(m.month), 'MMM')
  const solvedSeries: Series[] = [
    { key: 'alone', label: 'No person', className: 'bg-ai' },
    { key: 'handed', label: 'Handed over', className: 'bg-muted-foreground/30' },
  ]
  const solvedRows: BarRow[] = data.months.map((m) => ({
    key: m.month,
    label: month(m),
    title: `${format(parseISO(m.month), 'MMMM')} · ${show(pct(m.chats - m.handed, m.chats))} with no person`,
    values: { alone: m.chats - m.handed, handed: m.handed },
  }))
  const productRows: BarRow[] = data.months.map((m) => ({
    key: m.month,
    label: month(m),
    title: `${format(parseISO(m.month), 'MMMM')} · ${m.productChatsOrdered} of ${m.productChats} product chats`,
    values: { ordered: pct(m.productChatsOrdered, m.productChats) ?? 0 },
  }))
  return (
    <div className="flex flex-col gap-4">
      <StatStrip stats={stats} />
      <div className="grid gap-4 px-4 md:px-7 @5xl/reports:grid-cols-2">
        <Panel
          title="Solved with no person, by month"
          description="Customer chats the AI answered"
          action={<Legend series={solvedSeries} />}
        >
          <BarChart rows={solvedRows} series={solvedSeries} empty="No chats yet" label="Solved with no person" />
        </Panel>
        <Panel title="Product chats that ended in an order" description="An order within a week, by month">
          <BarChart
            rows={productRows}
            series={[{ key: 'ordered', label: 'Ended in an order', className: 'bg-ai' }]}
            format={(n) => `${n}%`}
            empty="No product chats yet"
            label="Product chats that ended in an order"
          />
        </Panel>
      </div>
      {data.website && <Website website={data.website} />}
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
    <div className="px-4 md:px-7">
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
