import {
  type ApprovalItem,
  formatMoney,
  formatMoneyTotals,
  type MoneyIn,
  type MoneyOverview,
  type MoneyPeriodKey,
  type ToCollect,
} from '@harbor/shared'
import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { format, formatDistanceToNowStrict } from 'date-fns'
import { ChevronDown, ChevronRight, Download, FileCheck, Plus } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { ScrollRow } from '@/components/data/scroll-row'
import { type Stat, StatStrip } from '@/components/data/stat-strip'
import { PageHeader } from '@/components/layout/page-header'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Skeleton } from '@/components/ui/skeleton'
import { openAssistant } from '@/features/assistant/open'
import { useAbility } from '@/hooks/use-ability'
import { approvalsQuery, customersOweQuery, moneyQuery } from '@/lib/api'
import { cn } from '@/lib/utils'
import { CustomersOwe } from './customers-owe'
import { PayoutSheet, ToCollectSheet } from './details'
import { Costs } from './expenses'

export type MoneyTab = 'collect' | 'owe' | 'received' | 'costs'

const PERIODS: { value: MoneyPeriodKey; label: string }[] = [
  { value: 'this-month', label: 'This month' },
  { value: 'last-month', label: 'Last month' },
  { value: '3-months', label: '3 months' },
]

/** Money still to come in is overdue after this many days with a courier or customer. */
const OVERDUE_DAYS = 7

/** Held asks that move money: they wait for the owner, every time. */
const MONEY_ASKS: ApprovalItem['kind'][] = ['refund', 'payment_check']

type Money = (n: number, currency?: string) => string

/** A line still to come in is late: past the day the customer named, or too long with a courier or payment. */
const isOverdue = (r: ToCollect) =>
  r.overdue > 0 || (r.oldestDays > OVERDUE_DAYS && r.source !== 'Not sent yet' && r.source !== 'Owed by customers')

/**
 * The shop's cash at a glance: four numbers for the period, the money asks waiting for the owner, then one tab each
 * for what's still to come in, what came in, what it cost, and (shops that sell on credit) who owes.
 */
export function Money() {
  const { period, tab } = useSearch({ from: '/_authenticated/money/' })
  const navigate = useNavigate({ from: '/money/' })
  const { data } = useQuery(moneyQuery(period))
  const { data: owing } = useQuery(customersOweQuery())
  const { data: asks = [] } = useQuery(approvalsQuery())
  const canEdit = useAbility().can('update', 'Workspace')
  const [collecting, setCollecting] = useState<string>()
  const [payout, setPayout] = useState<string>()
  const [adding, setAdding] = useState(false)
  const set = (next: { period?: MoneyPeriodKey; tab?: MoneyTab }) =>
    navigate({ search: (s) => ({ ...s, ...next }), replace: true })
  const money: Money = (n, currency = data?.currency) => (currency ? formatMoney(n, currency) : '')
  const waiting = asks.filter((a) => MONEY_ASKS.includes(a.kind))

  const tabs: { id: MoneyTab; label: string; count?: number }[] = [
    { id: 'collect', label: 'To collect', count: data?.toCollect.length },
    { id: 'received', label: 'Received', count: data?.received.length },
    { id: 'costs', label: 'Costs', count: data && data.out.length + data.expenses.length },
    // Only shops that sell on credit see it.
    ...(owing?.length || tab === 'owe' ? [{ id: 'owe' as const, label: 'Customers owe', count: owing?.length }] : []),
  ]

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto text-[13px]">
      <PageHeader
        title="Money"
        actions={
          <>
            <PeriodMenu value={period} onChange={(p) => set({ period: p })} />
            <Button
              size="sm"
              variant="outline"
              onClick={() => openAssistant('Check this payout statement from ')}
              aria-label="Check a statement"
            >
              <FileCheck data-icon="inline-start" />
              <span className="max-md:hidden">Check a statement</span>
            </Button>
            <Button size="icon-sm" variant="ghost" asChild>
              <a
                href={`/api/money/export?period=${period}`}
                download
                aria-label="Download for your accountant"
                title="Download for your accountant"
              >
                <Download />
              </a>
            </Button>
          </>
        }
      />

      {data ? (
        <StatStrip stats={headline(data, money, (t) => set({ tab: t }))} />
      ) : (
        <Skeleton className="mx-4 mt-3 h-20 shrink-0 rounded-[10px] md:mx-6" />
      )}

      {waiting.length > 0 && <Waiting asks={waiting} />}

      {/* The line under the tabs is a shadow, so the picked tab's underline draws over it in a row that scrolls. */}
      <div className="mt-5 flex shrink-0 items-center gap-3 px-4 shadow-[inset_0_-1px_0] shadow-border md:px-6">
        <ScrollRow as="nav" aria-label="Money" className="flex min-w-0 gap-5">
          {tabs.map((t) => (
            <Link
              key={t.id}
              to="/money"
              search={{ period, tab: t.id }}
              replace
              aria-current={tab === t.id ? 'page' : undefined}
              className={cn(
                'flex shrink-0 items-center gap-1.5 border-b-2 py-2.5 font-medium whitespace-nowrap transition-colors',
                tab === t.id
                  ? 'border-foreground text-foreground'
                  : 'border-transparent text-muted-foreground hover:text-foreground',
              )}
            >
              {t.label}
              {!!t.count && <span className="text-xs font-normal text-muted-foreground tabular-nums">{t.count}</span>}
            </Link>
          ))}
        </ScrollRow>
        {tab === 'costs' && canEdit && (
          <Button size="sm" variant="ghost" className="ms-auto" onClick={() => setAdding(true)}>
            <Plus data-icon="inline-start" />
            Add expense
          </Button>
        )}
      </div>

      <div className="flex flex-col gap-3 px-4 pt-4 pb-12 md:px-6">
        {!data ? (
          <Skeleton className="h-40 rounded-[10px]" />
        ) : tab === 'collect' ? (
          data.toCollect.length === 0 ? (
            <Empty>Every order is paid.</Empty>
          ) : (
            <ul aria-label="To collect" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {data.toCollect.map((r) => (
                <li key={`${r.source}-${r.currency}`}>
                  <CollectCard row={r} money={money} onOpen={() => setCollecting(r.source)} />
                </li>
              ))}
            </ul>
          )
        ) : tab === 'owe' ? (
          <CustomersOwe />
        ) : tab === 'received' ? (
          data.received.length === 0 ? (
            <Empty>Nothing came in this period.</Empty>
          ) : (
            <ul aria-label="Received" className="divide-y overflow-hidden rounded-[10px] border">
              {data.received.map((r) => (
                <li key={`${r.kind}-${r.id}`}>
                  <ReceivedRow row={r} money={money} onOpen={() => setPayout(r.id)} />
                </li>
              ))}
            </ul>
          )
        ) : (
          <Costs
            expenses={data.expenses}
            out={data.out}
            aiUsd={data.aiCostUsd}
            owed={data.owed}
            money={money}
            adding={adding}
            onAdding={setAdding}
          />
        )}
      </div>

      <ToCollectSheet source={collecting} money={money} onClose={() => setCollecting(undefined)} />
      <PayoutSheet id={payout} onClose={() => setPayout(undefined)} />
    </div>
  )
}

/**
 * The four numbers that matter: what's still out, what came in, what it cost, and what's left. Each in the shop's
 * currency, with money in any other currency beside it, never added in.
 */
function headline(data: MoneyOverview, money: Money, open: (tab: MoneyTab) => void): Stat[] {
  const { totals, otherCurrencies: other, profit } = data
  const beside = (...keys: (keyof MoneyOverview['otherCurrencies'])[]) => {
    const sums: Record<string, number> = {}
    for (const key of keys) for (const [c, n] of Object.entries(other[key] ?? {})) sums[c] = (sums[c] ?? 0) + n
    const shown = Object.entries(sums).filter(([, n]) => n !== 0)
    return shown.length ? `+ ${formatMoneyTotals(Object.fromEntries(shown), shown[0]?.[0] ?? '')}` : undefined
  }
  const late = data.toCollect.filter(isOverdue).reduce((n, r) => n + r.orders, 0)
  const orders = data.toCollect.reduce((n, r) => n + r.orders, 0)
  return [
    {
      label: 'To collect',
      value: money(totals.toCollect),
      aside: beside('toCollect'),
      hint: late ? `${late} late` : `${orders} ${orders === 1 ? 'order' : 'orders'}`,
      phoneHint: late ? `${late} late` : undefined,
      tone: late ? 'warning' : 'default',
      onClick: () => open('collect'),
    },
    {
      label: 'Received',
      value: money(totals.received),
      aside: beside('received'),
      onClick: () => open('received'),
    },
    {
      label: 'Costs',
      value: money(totals.fees + totals.refunds + totals.expenses),
      aside: beside('fees', 'refunds', 'expenses'),
      onClick: () => open('costs'),
    },
    {
      label: 'Left after costs',
      value: money(totals.left),
      // Profit needs item costs: until an order has them, say so instead of a zero.
      hint: profit.orders
        ? `Profit on sales ${money(profit.profit)}${profit.uncosted ? ` · ${profit.uncosted} without costs` : ''}`
        : profit.uncosted
          ? 'Add item costs to see profit'
          : undefined,
      tone: totals.left < 0 ? 'warning' : 'default',
    },
  ]
}

/** The period the numbers cover: one quiet menu, since every tab but To collect follows it. */
function PeriodMenu({ value, onChange }: { value: MoneyPeriodKey; onChange: (p: MoneyPeriodKey) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" variant="ghost" aria-label="Period">
          {PERIODS.find((p) => p.value === value)?.label}
          <ChevronDown data-icon="inline-end" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-36">
        <DropdownMenuRadioGroup value={value} onValueChange={(p) => onChange(p as MoneyPeriodKey)}>
          {PERIODS.map((p) => (
            <DropdownMenuRadioItem key={p.value} value={p.value}>
              {p.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Refunds and payment checks the AI is holding for the owner; each opens its card to approve or turn down. */
function Waiting({ asks }: { asks: ApprovalItem[] }) {
  return (
    <section aria-labelledby="money-waiting" className="flex flex-col gap-2 px-4 pt-5 md:px-6">
      <h2 id="money-waiting" className="font-medium text-foreground">
        Waiting for you <span className="text-xs font-normal text-muted-foreground tabular-nums">{asks.length}</span>
      </h2>
      <ul className="divide-y overflow-hidden rounded-[10px] border">
        {asks.map((a) => (
          <li key={a.id}>
            <Link to="/approve/$approvalId" params={{ approvalId: a.id }} className={rowClass}>
              <span className="size-1.5 shrink-0 rounded-full bg-warning" />
              <span className="min-w-0 flex-1 truncate font-medium text-foreground">{a.card?.title ?? a.summary}</span>
              <span className="shrink-0 text-xs text-muted-foreground">
                {formatDistanceToNowStrict(new Date(a.createdAt), { addSuffix: true })}
              </span>
              <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="py-6 text-muted-foreground">{children}</p>
}

const rowClass =
  'flex w-full items-center gap-3 px-3.5 py-3 text-start transition-colors hover:bg-accent/60 focus-visible:bg-accent focus-visible:outline-none md:px-4.5'

/** Who holds money for the shop, as a card: a courier, the customers of orders not sent yet, or online payments. */
function CollectCard({ row, money, onOpen }: { row: ToCollect; money: Money; onOpen: () => void }) {
  const late = isOverdue(row)
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex h-full w-full flex-col gap-2.5 rounded-[10px] border p-3.5 text-start transition-colors hover:bg-accent/40 focus-visible:bg-accent/40 focus-visible:outline-none"
    >
      <span className="flex w-full items-center gap-2">
        <span className="min-w-0 flex-1 truncate font-medium text-foreground">{row.source}</span>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
      </span>
      <span className="text-lg leading-tight font-medium tracking-[-0.01em] text-foreground tabular-nums">
        {money(row.amount, row.currency)}
      </span>
      <span
        className={cn(
          'mt-auto flex w-full items-center gap-2 border-t pt-2.5 text-xs text-muted-foreground',
          late && 'text-warning-foreground',
        )}
      >
        {late && <span className="size-1.5 shrink-0 rounded-full bg-warning" />}
        {row.orders} {row.orders === 1 ? 'order' : 'orders'} ·{' '}
        {row.overdue > 0
          ? `${row.overdue} past the day they said`
          : `oldest ${row.oldestDays} ${row.oldestDays === 1 ? 'day' : 'days'}`}
      </span>
    </button>
  )
}

/** Money that came in: a payout (opens its statement), an online payment, or an order marked paid. */
function ReceivedRow({ row, money, onOpen }: { row: MoneyIn; money: Money; onOpen: () => void }) {
  const body = (
    <>
      <span className="w-14 shrink-0 text-xs text-muted-foreground tabular-nums">
        {format(new Date(row.at), 'd MMM')}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate font-medium text-foreground">{row.source}</span>
        <span className="truncate text-xs text-muted-foreground">
          {row.kind === 'payout'
            ? `${row.orders} ${row.orders === 1 ? 'order' : 'orders'}`
            : `Order #${row.orderNumber}`}
          {row.fees > 0 && ` · ${money(row.fees, row.currency)} fees`}
        </span>
      </span>
      <span className="font-medium tabular-nums">{money(row.net, row.currency)}</span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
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
