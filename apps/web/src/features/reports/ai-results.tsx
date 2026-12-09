import { type AiResults, formatMoney } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { format, parseISO } from 'date-fns'
import { toast } from 'sonner'
import { type Stat, StatStrip } from '@/components/data/stat-strip'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { useAbility } from '@/hooks/use-ability'
import { aiResultsQuery, askRatingQuery, saveAskRating } from '@/lib/api'
import { Panel } from '.'
import { BarChart, type BarRow, Legend, type Series } from './charts'

const pct = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : null)
const show = (n: number | null) => (n === null ? '–' : `${n}%`)

/**
 * What the AI did on its own (Manifest's case-study numbers, from the shop's own data): solved with no person by
 * month, the orders it took, product chats that ended in an order, how its chats were checked, what customers ask
 * about, and, once there are some, ratings and the website's chatted-vs-didn't numbers.
 */
export function AiResultsView() {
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
      hint: now?.checked ? `of ${now.checked} chats checked` : 'by the Inspector',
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
      <AskRating />
      <div className="px-4 md:px-7">
        <Panel title="What customers ask about" description="Last 30 days">
          {data.asks.length ? (
            <ul aria-label="What customers ask about" className="flex flex-col divide-y">
              {data.asks.map((a) => (
                <li
                  key={a.title}
                  className="grid grid-cols-[minmax(0,12rem)_minmax(0,1fr)_3rem] items-center gap-3 py-2"
                >
                  <span className="truncate font-medium text-foreground">{a.title}</span>
                  <span className="flex min-w-0 items-center gap-3">
                    <span className="h-1.5 w-24 shrink-0 overflow-hidden rounded-full bg-muted">
                      <span
                        className="block h-full rounded-full bg-ai"
                        style={{ width: `${Math.round(a.share * 100)}%` }}
                      />
                    </span>
                    {a.quote && <span className="truncate text-muted-foreground">“{a.quote}”</span>}
                  </span>
                  <span className="text-end text-xs text-muted-foreground tabular-nums">
                    {Math.round(a.share * 100)}%
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground">Grouped each night from the day’s chats.</p>
          )}
        </Panel>
      </div>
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
        <div aria-label="Chatted vs didn't" className="flex flex-wrap gap-12">
          {pair('Bought', pct(w.boughtChatted, w.chatted), pct(w.boughtNot, not))}
          {w.cartChatted !== null && pair('Added to cart', pct(w.cartChatted, w.chatted), pct(w.cartNot ?? 0, not))}
        </div>
      </Panel>
    </div>
  )
}

/** Whether customers are asked "Was this helpful?" once a chat the AI handled alone goes quiet. */
function AskRating() {
  const queryClient = useQueryClient()
  const canEdit = useAbility().can('update', 'Workspace')
  const { data } = useQuery(askRatingQuery)
  const save = useMutation({
    mutationFn: (ask: boolean) => saveAskRating(ask),
    onSuccess: (r) => queryClient.setQueryData(askRatingQuery.queryKey, r),
    onError: (err) => toast.error(err.message),
  })
  if (!data) return null
  return (
    <label className="mx-4 flex items-center gap-3 rounded-[10px] border px-4 py-3 md:mx-7">
      <span className="flex flex-1 flex-col">
        <span className="font-medium text-foreground">Ask “Was this helpful?”</span>
        <span className="text-xs text-muted-foreground">Once, when a chat the AI handled alone goes quiet.</span>
      </span>
      <Switch
        checked={save.isPending ? Boolean(save.variables) : data.ask}
        disabled={!canEdit || save.isPending}
        onCheckedChange={(v) => save.mutate(v)}
        aria-label="Ask Was this helpful"
      />
    </label>
  )
}
