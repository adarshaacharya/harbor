import {
  formatMoney,
  type MoneyIn,
  type MoneyOut,
  type MoneyOverview,
  type MoneyPeriodKey,
  type ToCollect,
} from '@harbor/shared'
import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { format } from 'date-fns'
import { ChevronRight, Download, FileCheck } from 'lucide-react'
import { useState } from 'react'
import { type Stat, StatStrip } from '@/components/data/stat-strip'
import { ViewTabs } from '@/components/data/view-tabs'
import { PageHeader } from '@/components/layout/page-header'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { openAssistant } from '@/features/assistant/open'
import { customersOweQuery, moneyQuery } from '@/lib/api'
import { cn } from '@/lib/utils'
import { CustomersOwe } from './customers-owe'
import { PayoutSheet, ToCollectSheet } from './details'
import { Expenses } from './expenses'

type Tab = 'collect' | 'owe' | 'received' | 'out' | 'expenses'

const PERIODS: { value: MoneyPeriodKey; label: string }[] = [
  { value: 'this-month', label: 'This month' },
  { value: 'last-month', label: 'Last month' },
  { value: '3-months', label: '3 months' },
]

/** Money still to come in is overdue after this many days with a courier or customer. */
const OVERDUE_DAYS = 7

/** The shop's cash at a glance: what's still to come in, what came in, and what went out. */
export function Money() {
  const { period, tab } = useSearch({ from: '/_authenticated/money/' })
  const navigate = useNavigate({ from: '/money/' })
  const { data } = useQuery(moneyQuery(period))
  const { data: owing } = useQuery(customersOweQuery())
  const [collecting, setCollecting] = useState<string>()
  const [payout, setPayout] = useState<string>()
  const set = (next: { period?: MoneyPeriodKey; tab?: Tab }) =>
    navigate({ search: (s) => ({ ...s, ...next }), replace: true })
  const money = (n: number, currency = data?.currency) => (currency ? formatMoney(n, currency) : '')
  /** Money in other currencies beside a total, e.g. "+ USD 55" for a store that sells in dollars. */
  const others = (key: keyof MoneyOverview['otherCurrencies']) =>
    Object.entries(data?.otherCurrencies[key] ?? {})
      .map(([currency, n]) => `+ ${formatMoney(n, currency)}`)
      .join(' ') || undefined

  const stats: Stat[] = data
    ? [
        {
          label: 'To collect',
          value: money(data.totals.toCollect),
          aside: others('toCollect'),
          hint: 'Orders not paid yet',
          tone: data.toCollect.some(
            (r) =>
              r.overdue > 0 ||
              (r.oldestDays > OVERDUE_DAYS && r.source !== 'Not sent yet' && r.source !== 'Owed by customers'),
          )
            ? 'warning'
            : 'default',
          onClick: () => set({ tab: 'collect' }),
        },
        {
          label: 'Received',
          value: money(data.totals.received),
          aside: others('received'),
          hint: 'Reached you',
          onClick: () => set({ tab: 'received' }),
        },
        {
          label: 'Fees',
          value: money(data.totals.fees),
          aside: others('fees'),
          hint: 'Kept by couriers and wallets',
          onClick: () => set({ tab: 'out' }),
        },
        {
          label: 'Refunds',
          value: money(data.totals.refunds),
          aside: others('refunds'),
          hint: 'Given back',
          onClick: () => set({ tab: 'out' }),
        },
        {
          label: 'Expenses',
          value: money(data.totals.expenses),
          aside: others('expenses'),
          hint: 'Rent, ads, packaging',
          onClick: () => set({ tab: 'expenses' }),
        },
        {
          label: 'Profit on sales',
          value: money(data.profit.profit),
          hint: data.profit.uncosted
            ? `${data.profit.uncosted} ${data.profit.uncosted === 1 ? 'order' : 'orders'} left out: add item costs`
            : 'Sales less what the items cost you',
          tone: data.profit.profit < 0 || data.profit.uncosted > 0 ? 'warning' : 'default',
        },
        {
          label: 'Left after costs',
          value: money(data.totals.left),
          hint: 'Received, less all of the above',
          tone: data.totals.left < 0 ? 'warning' : 'default',
        },
      ]
    : []

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto text-[13px]">
      <PageHeader
        className="mb-4"
        title="Money"
        description="What's still to come in, what came in, and what went out."
        actions={
          <>
            <Button
              variant="outline"
              onClick={() => openAssistant('Check this payout statement from ')}
              className="max-md:h-10"
            >
              <FileCheck data-icon="inline-start" />
              <span className="max-md:hidden">Check a statement</span>
            </Button>
            <Button variant="ghost" asChild className="max-md:h-10">
              <a href={`/api/money/export?period=${period}`} download>
                <Download data-icon="inline-start" />
                <span className="max-md:hidden">For your accountant</span>
              </a>
            </Button>
          </>
        }
      />

      <div className="px-4 pb-3 md:px-6">
        <ViewTabs label="Period" tabs={PERIODS} value={period} onChange={(p) => set({ period: p })} className="w-fit" />
      </div>
      {data ? (
        // Seven totals are too many for one row: four, then three.
        <StatStrip stats={stats} className="lg:grid-flow-row lg:grid-cols-4 lg:auto-cols-auto" />
      ) : (
        <Skeleton className="mx-4 mt-3 h-20 shrink-0 rounded-[10px] md:mx-6" />
      )}

      <div className="flex flex-col gap-3 px-4 pt-5 pb-8 md:px-6">
        <ViewTabs
          label="Money"
          className="w-fit max-w-full"
          value={tab}
          onChange={(t) => set({ tab: t })}
          tabs={[
            { value: 'collect', label: 'To collect', count: data?.toCollect.length },
            // Only shops that sell on credit see it.
            ...(owing?.length || tab === 'owe'
              ? [{ value: 'owe' as const, label: 'Customers owe', count: owing?.length }]
              : []),
            { value: 'received', label: 'Received', count: data?.received.length },
            { value: 'out', label: 'Fees and refunds', count: data?.out.length },
            { value: 'expenses', label: 'Expenses', count: data?.expenses.length },
          ]}
        />
        {!data ? (
          <Skeleton className="h-40 rounded-[10px]" />
        ) : tab === 'collect' ? (
          <Rows empty="Nothing to collect. Every order is paid.">
            {data.toCollect.map((r) => (
              <CollectRow
                key={`${r.source}-${r.currency}`}
                row={r}
                money={money}
                onOpen={() => setCollecting(r.source)}
              />
            ))}
          </Rows>
        ) : tab === 'owe' ? (
          <CustomersOwe />
        ) : tab === 'received' ? (
          <Rows empty="Nothing came in during this period.">
            {data.received.map((r) => (
              <ReceivedRow key={`${r.kind}-${r.id}`} row={r} money={money} onOpen={() => setPayout(r.id)} />
            ))}
          </Rows>
        ) : tab === 'expenses' ? (
          <Expenses expenses={data.expenses} aiUsd={data.aiCostUsd} owed={data.owed} money={money} />
        ) : (
          <Rows empty="No fees or refunds in this period.">
            {data.out.map((r) => (
              <OutRow key={`${r.kind}-${r.at}-${r.orderNumber ?? r.source}`} row={r} money={money} />
            ))}
          </Rows>
        )}
      </div>

      <ToCollectSheet source={collecting} money={money} onClose={() => setCollecting(undefined)} />
      <PayoutSheet id={payout} onClose={() => setPayout(undefined)} />
    </div>
  )
}

/** A bordered list of rows, or one line saying there's nothing. */
function Rows({ empty, children }: { empty: string; children: React.ReactNode[] }) {
  if (children.length === 0) return <p className="py-6 text-muted-foreground">{empty}</p>
  return <div className="divide-y overflow-hidden rounded-[10px] border">{children}</div>
}

const rowClass =
  'flex w-full items-center gap-3 px-3.5 py-3 text-start transition-colors hover:bg-accent/60 focus-visible:bg-accent focus-visible:outline-none md:px-4.5'

/** Who holds money for the shop: a courier, the customers of orders not sent yet, or online payments. */
function CollectRow({
  row,
  money,
  onOpen,
}: {
  row: ToCollect
  money: (n: number, currency?: string) => string
  onOpen: () => void
}) {
  // Credit sales are late by the day the customer named; the rest by how long the money has been out.
  const overdue =
    row.overdue > 0 ||
    (row.oldestDays > OVERDUE_DAYS && row.source !== 'Not sent yet' && row.source !== 'Owed by customers')
  return (
    <button type="button" onClick={onOpen} className={rowClass}>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="font-medium text-foreground">{row.source}</span>
        <span className={cn('text-xs text-muted-foreground', overdue && 'text-warning-foreground')}>
          {row.orders} {row.orders === 1 ? 'order' : 'orders'} ·{' '}
          {row.overdue > 0
            ? `${row.overdue} past the day they said`
            : `oldest ${row.oldestDays} ${row.oldestDays === 1 ? 'day' : 'days'}`}
        </span>
      </span>
      <span className="font-medium tabular-nums">{money(row.amount, row.currency)}</span>
      <ChevronRight className="size-4 text-muted-foreground" />
    </button>
  )
}

/** Money that came in: a payout (opens its statement), an online payment, or an order marked paid. */
function ReceivedRow({
  row,
  money,
  onOpen,
}: {
  row: MoneyIn
  money: (n: number, currency?: string) => string
  onOpen: () => void
}) {
  const body = (
    <>
      <span className="w-14 shrink-0 text-xs text-muted-foreground tabular-nums">
        {format(new Date(row.at), 'd MMM')}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate font-medium text-foreground">{row.source}</span>
        <span className="text-xs text-muted-foreground">
          {row.kind === 'payout'
            ? `${row.orders} ${row.orders === 1 ? 'order' : 'orders'}`
            : `Order #${row.orderNumber}`}
          {row.fees > 0 && ` · ${money(row.collected, row.currency)} collected, ${money(row.fees, row.currency)} fees`}
        </span>
      </span>
      <span className="font-medium tabular-nums">{money(row.net, row.currency)}</span>
      <ChevronRight className="size-4 text-muted-foreground" />
    </>
  )
  if (row.kind === 'payout') {
    return (
      <button type="button" onClick={onOpen} className={rowClass}>
        {body}
      </button>
    )
  }
  return (
    <Link to="/orders" search={{ status: 'all', order: row.orderNumber ?? undefined }} className={rowClass}>
      {body}
    </Link>
  )
}

/** Money that went out: fees a payer kept, or a refund the owner approved. */
function OutRow({ row, money }: { row: MoneyOut; money: (n: number, currency?: string) => string }) {
  const body = (
    <>
      <span className="w-14 shrink-0 text-xs text-muted-foreground tabular-nums">
        {format(new Date(row.at), 'd MMM')}
      </span>
      <span className="min-w-0 flex-1 truncate font-medium text-foreground">
        {row.kind === 'fee' ? `Fees kept by ${row.source}` : `Refund for order #${row.orderNumber}`}
      </span>
      <span className="font-medium tabular-nums">−{money(row.amount, row.currency)}</span>
    </>
  )
  if (row.kind === 'refund' && row.orderNumber) {
    return (
      <Link to="/orders" search={{ status: 'all', order: row.orderNumber }} className={rowClass}>
        {body}
        <ChevronRight className="size-4 text-muted-foreground" />
      </Link>
    )
  }
  return <div className={cn(rowClass, 'hover:bg-transparent')}>{body}</div>
}
