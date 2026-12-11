import {
  type AdReport,
  type Channel,
  type DeliveryOutcomes,
  type DeliveryReport,
  formatMoney,
  LINK_ATTRIBUTION_DAYS,
  type LinkReport,
  REPORT_RANGES,
  type ReportData,
  type ReportSummary,
} from '@harbor/shared'
import { useQuery } from '@tanstack/react-query'
import { getRouteApi } from '@tanstack/react-router'
import { format, parseISO } from 'date-fns'
import { ArrowDown, ArrowUp, ChartColumn } from 'lucide-react'
import { type ReactNode, useId } from 'react'
import { type Stat, StatStrip } from '@/components/data/stat-strip'
import { ViewTabs } from '@/components/data/view-tabs'
import { PageHeader } from '@/components/layout/page-header'
import { Skeleton } from '@/components/ui/skeleton'
import { ContactAvatar, channelMeta } from '@/features/inbox/channel'
import { TargetsView } from '@/features/targets'
import { chatLinksQuery, reportQuery, salePagesQuery } from '@/lib/api'
import { cn } from '@/lib/utils'
import { BarChart, type BarRow, HourHeatmap, Legend, type Series } from './charts'
import { SavedReports } from './saved'

const route = getRouteApi('/_authenticated/reports/')

// Brand hues from the series palette in theme.css, in an order where neighbours in a stack stay apart for
// colour-blind readers.
const CHANNEL_ORDER: Channel[] = ['whatsapp', 'messenger', 'instagram', 'email', 'widget']
const channelColor = (channel: Channel) => `var(--series-${channel})`

/** "8s", "12m", "3h 20m", "2d 4h". */
export function formatDuration(seconds: number | null) {
  if (seconds === null) return '—'
  if (seconds < 60) return `${Math.max(1, Math.round(seconds))}s`
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return minutes % 60 ? `${hours}h ${minutes % 60}m` : `${hours}h`
  const days = Math.floor(hours / 24)
  return hours % 24 ? `${days}d ${hours % 24}h` : `${days}d`
}

const pct = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : 0)

/** Axis labels skip the currency: "12K". The tooltip shows full amounts. */
const compact = (n: number) => new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n)

/** Change against the previous period. `lowerIsBetter` flips the colour, e.g. for reply time. */
function Delta({
  now,
  before,
  days,
  lowerIsBetter,
  points,
}: {
  now: number | null
  before: number | null
  days: number
  lowerIsBetter?: boolean
  /** Show the difference in percentage points instead of a relative change. */
  points?: boolean
}) {
  if (now === null || before === null || (!points && before === 0)) return null
  const change = points ? now - before : Math.round(((now - before) / before) * 100)
  if (change === 0) return null
  const good = lowerIsBetter ? change < 0 : change > 0
  const Icon = change > 0 ? ArrowUp : ArrowDown
  return (
    <span
      title={`Compared with the ${days} days before`}
      className={cn(
        'inline-flex items-center gap-0.5 text-xs font-medium tabular-nums',
        good ? 'text-success-foreground' : 'text-destructive',
      )}
    >
      <Icon className="size-3" strokeWidth={2.5} />
      {Math.abs(change)}
      {points ? ' pts' : '%'}
    </span>
  )
}

export function Panel({
  title,
  description,
  action,
  className,
  children,
}: {
  title: string
  description?: string
  action?: ReactNode
  className?: string
  children: ReactNode
}) {
  const id = useId()
  return (
    <section
      aria-labelledby={id}
      className={cn('flex min-w-0 flex-col gap-4 rounded-[10px] border p-4 md:p-5', className)}
    >
      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="flex flex-col gap-0.5">
          <h2 id={id} className="text-sm font-semibold text-foreground">
            {title}
          </h2>
          {description && <p className="text-xs text-muted-foreground">{description}</p>}
        </div>
        {action}
      </header>
      {children}
    </section>
  )
}

function summaryStats(r: ReportData): Stat[] {
  const { current: c, previous: p, days } = r
  const aiRate = (s: ReportSummary) => (s.conversations ? pct(s.aiAlone, s.conversations) : null)
  return [
    {
      label: 'Conversations',
      value: c.conversations.toLocaleString(),
      aside: <Delta now={c.conversations} before={p.conversations} days={days} />,
      hint: c.unanswered ? `${c.unanswered} still waiting for a reply` : 'Chats where a customer wrote',
      phoneHint: c.unanswered ? `${c.unanswered} waiting` : 'Customer chats',
      tone: c.unanswered ? 'attention' : undefined,
    },
    {
      label: 'First reply',
      value: formatDuration(c.firstReply),
      aside: <Delta now={c.firstReply} before={p.firstReply} days={days} lowerIsBetter />,
      hint: `Usually: AI ${formatDuration(c.aiFirstReply)} · team ${formatDuration(c.teamFirstReply)}`,
      phoneHint: 'Median wait',
    },
    {
      label: 'AI handled alone',
      value: `${aiRate(c) ?? 0}%`,
      aside: <Delta now={aiRate(c)} before={aiRate(p)} days={days} points />,
      hint: `${c.aiAlone} of ${c.conversations} chats, no teammate needed`,
      phoneHint: `${c.aiAlone} chats`,
    },
    {
      label: 'Sales',
      value: formatMoney(c.sales, r.currency),
      aside: <Delta now={c.sales} before={p.sales} days={days} />,
      hint: `${c.orders} ${c.orders === 1 ? 'order' : 'orders'}${c.aiOrders ? ` · ${c.aiOrders} taken by AI` : ''}`,
      phoneHint: `${c.orders} orders`,
    },
  ]
}

const dayLabel = (date: string, days: number) => format(parseISO(date), days > 7 ? 'd MMM' : 'EEE')

export function Reports() {
  const { days = 30, view, target } = route.useSearch()
  const navigate = route.useNavigate()
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
  const { data, isPending, isError, error } = useQuery({ ...reportQuery({ days, tz }), enabled: !view })
  const views = (
    <ViewTabs
      label="Report"
      value={view ?? 'overview'}
      onChange={(v) =>
        void navigate({
          search: (s) => ({ ...s, view: v === 'targets' || v === 'saved' ? v : undefined }),
          replace: true,
        })
      }
      tabs={[
        { value: 'overview', label: 'Overview' },
        { value: 'saved', label: 'Your reports' },
        { value: 'targets', label: 'Targets' },
      ]}
    />
  )
  if (view === 'saved')
    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto pb-8 text-[13px]">
        <PageHeader className="mb-4" title="Reports" actions={views} />
        <SavedReports />
      </div>
    )
  if (view === 'targets')
    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto pb-8 text-[13px]">
        <PageHeader className="mb-4" title="Reports" description="Numbers to reach by a date." actions={views} />
        <TargetsView selected={target} />
      </div>
    )

  return (
    <div className="@container/reports flex min-h-0 flex-1 flex-col overflow-y-auto pb-8 text-[13px]">
      <PageHeader
        className="mb-4"
        title="Reports"
        description="How your chats, AI and sales are going."
        actions={
          <>
            {views}
            <ViewTabs
              label="Time range"
              value={String(days)}
              onChange={(v) => {
                const next = Number(v) as (typeof REPORT_RANGES)[number]
                void navigate({ search: (s) => ({ ...s, days: next === 30 ? undefined : next }), replace: true })
              }}
              tabs={REPORT_RANGES.map((d) => ({ value: String(d), label: `${d} days` }))}
            />
          </>
        }
      />

      {isError && (
        <p className="mx-4 rounded-[10px] border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive md:mx-6">
          Could not load reports: {error.message}
        </p>
      )}

      {isPending && (
        <div className="flex flex-col gap-4 px-4 md:px-6">
          <Skeleton className="h-24 rounded-[10px]" />
          <div className="grid gap-4 lg:grid-cols-3">
            <Skeleton className="h-80 rounded-[10px] lg:col-span-2" />
            <Skeleton className="h-80 rounded-[10px]" />
          </div>
        </div>
      )}

      {data && <ReportBody data={data} />}
    </div>
  )
}

function ReportBody({ data }: { data: ReportData }) {
  const { days, currency } = data
  const present = new Set(data.channels.map((c) => c.channel))
  const series: Series[] = CHANNEL_ORDER.filter((c) => present.has(c)).map((c) => ({
    key: c,
    label: channelMeta[c].label,
    color: channelColor(c),
  }))
  const chatRows: BarRow[] = data.daily.map((d) => ({
    key: d.date,
    label: dayLabel(d.date, days),
    title: format(parseISO(d.date), 'EEEE, d MMM'),
    values: d.channels,
  }))
  const salesRows: BarRow[] = data.daily.map((d) => ({
    key: d.date,
    label: dayLabel(d.date, days),
    title: `${format(parseISO(d.date), 'EEEE, d MMM')} · ${d.orders} ${d.orders === 1 ? 'order' : 'orders'}`,
    values: { sales: d.sales },
  }))
  const totalChats = data.current.conversations

  return (
    <div className="flex flex-col gap-4">
      <StatStrip stats={summaryStats(data)} />

      <div className="grid gap-4 px-4 md:px-6 @5xl/reports:grid-cols-3">
        <Panel
          title="Conversations"
          description="By the day the customer first wrote"
          action={series.length > 1 && <Legend series={series} />}
          className="@5xl/reports:col-span-2"
        >
          <BarChart
            label="Conversations per day by channel"
            rows={chatRows}
            series={series.length ? series : [{ key: 'none', label: 'Chats', color: 'var(--primary)' }]}
            empty="No customer messages in this range"
          />
        </Panel>

        <Panel title="Channels" description={`Last ${days} days`}>
          {data.channels.length === 0 ? (
            <p className="text-muted-foreground">No channel activity yet.</p>
          ) : (
            <ul className="flex flex-col gap-4">
              {data.channels.map((c) => {
                const meta = channelMeta[c.channel]
                return (
                  <li key={c.channel} className="flex flex-col gap-1.5">
                    <div className="flex items-center gap-2">
                      <span
                        className={cn(
                          'flex size-5 items-center justify-center rounded-md [&_svg]:size-3',
                          meta.className,
                        )}
                      >
                        <meta.icon strokeWidth={2.5} />
                      </span>
                      <span className="flex-1 font-medium text-foreground">{meta.label}</span>
                      <span className="font-medium text-foreground tabular-nums">{c.conversations}</span>
                      <span className="w-9 text-end text-xs text-muted-foreground tabular-nums">
                        {pct(c.conversations, totalChats)}%
                      </span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                      <div
                        style={{ width: `${pct(c.conversations, totalChats)}%`, background: channelColor(c.channel) }}
                        className="h-full rounded-full"
                      />
                    </div>
                    <p className="flex flex-wrap gap-x-2.5 text-xs text-muted-foreground">
                      <span>AI alone {pct(c.aiAlone, c.conversations)}%</span>
                      <span>Reply {formatDuration(c.firstReply)}</span>
                      {c.sales > 0 && <span className="text-foreground">{formatMoney(c.sales, currency)}</span>}
                    </p>
                  </li>
                )
              })}
            </ul>
          )}
        </Panel>

        <Panel
          title="Sales"
          description={`In ${currency}, orders not cancelled, by the day they were placed`}
          className="@5xl/reports:col-span-2"
        >
          <BarChart
            label="Sales per day"
            rows={salesRows}
            series={[{ key: 'sales', label: 'Sales', color: 'var(--primary)' }]}
            format={(n) => formatMoney(n, currency)}
            formatAxis={compact}
            empty="No orders in this range"
          />
        </Panel>

        <Panel title="Team" description="Replies sent by each teammate">
          {data.team.length === 0 ? (
            <p className="text-muted-foreground">
              {data.current.aiAlone > 0 ? 'The AI handled every chat on its own.' : 'No teammate replies yet.'}
            </p>
          ) : (
            <table className="w-full text-[13px]">
              <thead className="text-xs text-muted-foreground">
                <tr>
                  <th className="pb-2 text-start font-normal">Teammate</th>
                  <th className="pb-2 ps-3 text-end font-normal whitespace-nowrap">Replies</th>
                  <th className="pb-2 ps-3 text-end font-normal whitespace-nowrap">Chats</th>
                  <th
                    className="pb-2 ps-3 text-end font-normal whitespace-nowrap"
                    title="Median time to their first reply"
                  >
                    First reply
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.team.map((m) => (
                  <tr key={m.userId} className="border-t">
                    <td className="py-2">
                      <span className="flex min-w-0 items-center gap-2">
                        <ContactAvatar name={m.name} size="sm" />
                        <span className="truncate font-medium text-foreground">{m.name}</span>
                      </span>
                    </td>
                    <td className="py-2 ps-3 text-end tabular-nums">{m.replies}</td>
                    <td className="py-2 ps-3 text-end tabular-nums">{m.conversations}</td>
                    <td className="py-2 ps-3 text-end tabular-nums">{formatDuration(m.firstReply)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>

        <Deliveries report={data.deliveries} days={days} currency={currency} />
        <Links report={data.links} days={days} currency={currency} />
        {data.ads.ads.length > 0 && <Ads report={data.ads} days={days} currency={currency} />}

        <Panel
          title="Busiest hours"
          description="When customers message you, in your time zone"
          className="@5xl/reports:col-span-3"
        >
          {data.hours.flat().some((n) => n > 0) ? (
            <HourHeatmap hours={data.hours} />
          ) : (
            <p className="flex items-center gap-2 text-muted-foreground">
              <ChartColumn className="size-4" />
              Not enough messages yet to show a pattern.
            </p>
          )}
        </Panel>
      </div>
    </div>
  )
}

/** A rate only once something settled: "—" reads better than a 0% made of nothing. */
const rate = (part: number, whole: number) => (whole ? `${pct(part, whole)}%` : '—')

function OutcomeTable({ label, rows }: { label: string; rows: DeliveryOutcomes[] }) {
  return (
    <table className="w-full text-[13px]">
      <thead className="text-xs text-muted-foreground">
        <tr>
          <th className="pb-2 text-start font-normal">{label}</th>
          <th className="pb-2 ps-3 text-end font-normal whitespace-nowrap">Delivered</th>
          <th className="pb-2 ps-3 text-end font-normal whitespace-nowrap">Came back</th>
          <th className="w-14 pb-2 ps-3 text-end font-normal" />
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.name} className="border-t">
            <td className="max-w-0 truncate py-2 font-medium text-foreground">{r.name}</td>
            <td className="py-2 ps-3 text-end tabular-nums">{r.settled - r.returned}</td>
            <td className="py-2 ps-3 text-end tabular-nums">{r.returned}</td>
            <td
              className={cn(
                'py-2 ps-3 text-end tabular-nums',
                r.returned ? 'text-destructive' : 'text-muted-foreground',
              )}
            >
              {rate(r.returned, r.settled)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/** How sent parcels ended: how much goes cash on delivery, how often it comes back, and what that costs. */
function Deliveries({ report: r, days, currency }: { report: DeliveryReport; days: number; currency: string }) {
  const figures = [
    { label: 'Cash on delivery', value: rate(r.codSent, r.sent), note: `${r.codSent} of ${r.sent}` },
    {
      label: 'Came back, cash on delivery',
      value: rate(r.codReturned, r.codSettled),
      note: `${r.codReturned} of ${r.codSettled}`,
    },
    {
      label: 'Came back, confirmed in chat',
      value: rate(r.confirmedReturned, r.confirmedSettled),
      note: `${r.confirmedReturned} of ${r.confirmedSettled}`,
    },
    {
      label: 'Came back, paid first',
      value: rate(r.prepaidReturned, r.prepaidSettled),
      note: `${r.prepaidReturned} of ${r.prepaidSettled}`,
    },
    { label: 'Lost on returns', value: formatMoney(r.lost, currency), note: 'Delivery charges' },
  ]
  return (
    <>
      <Panel
        title="Deliveries"
        description={`Orders sent in the last ${days} days${r.onTheWay ? ` · ${r.onTheWay} still on the way` : ''}`}
        className="@5xl/reports:col-span-2"
      >
        {r.sent === 0 ? (
          <p className="text-muted-foreground">No orders sent in this range.</p>
        ) : (
          <>
            <dl className="grid grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-4">
              {figures.map((f) => (
                <div key={f.label} className="flex flex-col gap-0.5">
                  <dt className="text-xs text-muted-foreground">{f.label}</dt>
                  <dd className="text-lg font-semibold text-foreground tabular-nums">{f.value}</dd>
                  <dd className="text-xs text-muted-foreground tabular-nums">{f.note}</dd>
                </div>
              ))}
            </dl>
            {r.couriers.length > 0 && <OutcomeTable label="Courier" rows={r.couriers} />}
          </>
        )}
      </Panel>
      <Panel title="Came back most" description="By town">
        {r.cities.some((c) => c.returned) ? (
          <OutcomeTable label="Town" rows={r.cities} />
        ) : (
          <p className="text-muted-foreground">Nothing came back in this range.</p>
        )}
      </Panel>
    </>
  )
}

/** "shop.com/sale/red-kurta": the address without the parts everyone has. */
const linkLabel = (url: string) => url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')

/**
 * Every link the shop uses: links sent in chat (how many opened, and orders within days of opening one), then chat
 * links and sale pages since they were made. The only place their numbers show; Settings›Links lists them.
 */
function Links({ report: r, days, currency }: { report: LinkReport; days: number; currency: string }) {
  const { data: chatLinks } = useQuery(chatLinksQuery)
  const { data: salePages = [] } = useQuery(salePagesQuery)
  const shared = chatLinks?.links ?? []
  const figures = [
    { label: 'Sent', value: String(r.sent) },
    { label: 'Opened', value: rate(r.opened, r.sent), note: `${r.opened} of ${r.sent}` },
    { label: 'Orders after', value: String(r.orders) },
    { label: 'Sales after', value: formatMoney(r.sales, currency) },
  ]
  return (
    <Panel
      title="Links"
      description={`Sent in chats in the last ${days} days · orders within ${LINK_ATTRIBUTION_DAYS} days of opening one`}
      className="@5xl/reports:col-span-3"
    >
      {r.sent === 0 ? (
        <p className="text-muted-foreground">No links sent in chats in this range.</p>
      ) : (
        <>
          <dl className="grid grid-cols-[repeat(auto-fill,minmax(8rem,1fr))] gap-4">
            {figures.map((f) => (
              <div key={f.label} className="flex flex-col gap-0.5">
                <dt className="text-xs text-muted-foreground">{f.label}</dt>
                <dd className="text-lg font-semibold text-foreground tabular-nums">{f.value}</dd>
                {f.note && <dd className="text-xs text-muted-foreground tabular-nums">{f.note}</dd>}
              </div>
            ))}
          </dl>
          <table className="w-full table-fixed text-[13px]">
            <thead className="text-xs text-muted-foreground">
              <tr>
                <th className="pb-2 text-start font-normal">Link</th>
                <th className="w-20 pb-2 ps-3 text-end font-normal">Opened</th>
                <th className="w-16 pb-2 ps-3 text-end font-normal">Orders</th>
                <th className="w-28 pb-2 ps-3 text-end font-normal">Sales</th>
              </tr>
            </thead>
            <tbody>
              {r.links.map((l) => (
                <tr key={l.url} className="border-t">
                  <td className="truncate py-2 font-medium text-foreground" title={l.url}>
                    {linkLabel(l.url)}
                  </td>
                  <td className="py-2 ps-3 text-end tabular-nums">
                    {l.opened}
                    <span className="text-muted-foreground">/{l.sent}</span>
                  </td>
                  <td className="py-2 ps-3 text-end tabular-nums">{l.orders}</td>
                  <td className="truncate py-2 ps-3 text-end tabular-nums">
                    {l.sales ? formatMoney(l.sales, currency) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      {shared.length > 0 && (
        <SinceMade
          label="Chat links"
          head={['Chats', 'Orders', 'Sales']}
          rows={shared.map((l) => ({
            key: l.id,
            name: l.name,
            cells: [String(l.chats), String(l.orders), l.sales ? formatMoney(l.sales, currency) : '—'],
          }))}
        />
      )}
      {salePages.length > 0 && (
        <SinceMade
          label="Sale pages"
          head={['Visits', 'Orders', 'Sales']}
          rows={salePages.map((p) => ({
            key: p.id,
            name: p.title,
            cells: [
              String(p.opens),
              p.orders === null ? '—' : String(p.orders),
              p.sales ? formatMoney(p.sales, currency) : '—',
            ],
          }))}
        />
      )}
    </Panel>
  )
}

/** Links counted since they were made, not for the period above. */
function SinceMade({
  label,
  head,
  rows,
}: {
  label: string
  head: [string, string, string]
  rows: { key: string; name: string; cells: string[] }[]
}) {
  return (
    <table className="w-full table-fixed text-[13px]">
      <thead className="text-xs text-muted-foreground">
        <tr>
          <th className="pb-2 text-start font-normal">
            {label} <span className="text-faint-foreground">· since made</span>
          </th>
          <th className="w-16 pb-2 ps-3 text-end font-normal">{head[0]}</th>
          <th className="w-16 pb-2 ps-3 text-end font-normal">{head[1]}</th>
          <th className="w-28 pb-2 ps-3 text-end font-normal">{head[2]}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key} className="border-t">
            <td className="truncate py-2 font-medium text-foreground">{r.name}</td>
            {r.cells.map((c, i) => (
              <td key={head[i]} className="truncate py-2 ps-3 text-end tabular-nums">
                {c}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/** Chats started from the shop's ads, by ad, and the sales they led to. Shown once an ad has started a chat. */
function Ads({ report, days, currency }: { report: AdReport; days: number; currency: string }) {
  return (
    <Panel
      title="From ads"
      description={`Chats started from your ads in the last ${days} days`}
      className="@5xl/reports:col-span-3"
    >
      <table className="w-full table-fixed text-[13px]">
        <thead className="text-xs text-muted-foreground">
          <tr>
            <th className="pb-2 text-start font-normal">Ad</th>
            <th className="w-16 pb-2 ps-3 text-end font-normal">Chats</th>
            <th className="w-16 pb-2 ps-3 text-end font-normal">Orders</th>
            <th className="w-28 pb-2 ps-3 text-end font-normal">Sales</th>
          </tr>
        </thead>
        <tbody>
          {report.ads.map((a) => (
            <tr key={a.headline} className="border-t">
              <td className="truncate py-2 font-medium text-foreground">{a.headline}</td>
              <td className="py-2 ps-3 text-end tabular-nums">{a.chats}</td>
              <td className="py-2 ps-3 text-end tabular-nums">{a.orders}</td>
              <td className="truncate py-2 ps-3 text-end tabular-nums">
                {a.sales ? formatMoney(a.sales, currency) : '—'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Panel>
  )
}
