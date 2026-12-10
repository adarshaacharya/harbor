import {
  type AiUsageModel,
  type AiUsageReport,
  formatMoney,
  formatMoneyTotals,
  formatUsd,
  USAGE_RANGES,
  type UsageRange,
} from '@harbor/shared'
import { useQuery } from '@tanstack/react-query'
import { getRouteApi } from '@tanstack/react-router'
import { Download, TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import { ViewTabs } from '@/components/data/view-tabs'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { aiUsageQuery } from '@/lib/api'
import { cn } from '@/lib/utils'
import { AgentList, ChannelList, ModelList, TopCosts } from './breakdowns'
import { DailyStrip, type SplitBy, splitSeries } from './chart'
import { LimitDialog } from './limit-dialog'
import { PriceDialog } from './price-dialog'

const route = getRouteApi('/_authenticated/settings/ai-model')

const RANGE_LABEL: Record<UsageRange, string> = { month: 'This month', 'last-month': 'Last month', '30d': '30 days' }

type By = SplitBy | 'top'
const BY: { value: By; label: string }[] = [
  { value: 'agent', label: 'Agents' },
  { value: 'channel', label: 'Channels' },
  { value: 'model', label: 'Models' },
  { value: 'top', label: 'Top costs' },
]

const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0)

/**
 * The AI model page's Usage tab, for owners and admins: what the AI cost in a period against the limit, then where it
 * went, by agent, channel or model, or its costliest chats and routine runs. Numbers and names only; anything that
 * needs a sentence sits in a tooltip or a dialog.
 */
export function AiUsage() {
  const range = route.useSearch().range ?? 'month'
  const navigate = route.useNavigate()
  const { data, isError, error } = useQuery(aiUsageQuery(range))
  const [editingLimit, setEditingLimit] = useState(false)
  const [pricing, setPricing] = useState<AiUsageModel | null>(null)
  const [by, setBy] = useState<By>('agent')

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <ViewTabs
          label="Period"
          value={range}
          onChange={(next) =>
            void navigate({
              search: (prev) => ({ ...prev, range: next === 'month' ? undefined : next }),
              replace: true,
            })
          }
          tabs={USAGE_RANGES.map((r) => ({ value: r, label: RANGE_LABEL[r] }))}
        />
        <div className="flex items-center gap-1.5">
          <Button size="icon-sm" variant="ghost" asChild>
            <a href={`/api/ai/usage/export?range=${range}`} download aria-label="Download" title="Download">
              <Download />
            </a>
          </Button>
          <Button size="sm" variant="outline" onClick={() => setEditingLimit(true)} disabled={!data}>
            {data?.month.limit === null ? 'Set limit' : 'Edit limit'}
          </Button>
        </div>
      </div>

      {isError ? (
        <p className="text-destructive">Could not load usage: {error.message}</p>
      ) : !data ? (
        <div className="flex flex-col gap-8">
          <Skeleton className="h-28 rounded-[10px]" />
          <Skeleton className="h-64 rounded-[10px]" />
        </div>
      ) : (
        <div className="flex flex-col gap-10">
          <Spent data={data} onUnpriced={() => setBy('model')} />
          <WhereItWent data={data} by={by} onBy={setBy} onPrice={setPricing} />
        </div>
      )}
      <LimitDialog month={editingLimit ? (data?.month ?? null) : null} onClose={() => setEditingLimit(false)} />
      <PriceDialog model={pricing} onClose={() => setPricing(null)} />
    </>
  )
}

/** The one bordered block: spent against the limit, and the orders the AI took beside it. */
function Spent({ data, onUnpriced }: { data: AiUsageReport; onUnpriced: () => void }) {
  const { month, total, range, results } = data
  const spent = range === 'month' ? month.spent : total.cost
  const limit = range === '30d' ? null : month.limit
  const share = limit ? spent / limit : 0
  const fill = share >= 1 ? 'bg-destructive' : share >= 0.8 ? 'bg-warning' : 'bg-primary'
  const forecast = range === 'month' ? month.forecast : null

  return (
    <section
      aria-label="Spent"
      className="flex flex-wrap items-end justify-between gap-x-10 gap-y-5 rounded-[10px] border p-5"
    >
      <div className="flex min-w-0 flex-[1_1_240px] flex-col gap-3">
        <span className="text-xs text-muted-foreground">Spent</span>
        <span className="flex items-baseline gap-2">
          <Tooltip>
            <TooltipTrigger asChild>
              <span
                data-testid="usage-hero"
                className="cursor-default text-[32px] leading-none font-semibold tracking-[-0.025em] text-foreground tabular-nums"
              >
                {formatUsd(spent)}
              </span>
            </TooltipTrigger>
            <TooltipContent>
              Estimated from model prices{forecast !== null && ` · on pace for ${formatUsd(forecast)}`}
            </TooltipContent>
          </Tooltip>
          {limit !== null && <span className="text-muted-foreground tabular-nums">/ {formatUsd(limit)}</span>}
          {total.unpricedCalls > 0 && (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={onUnpriced}
                  aria-label={`${total.unpricedCalls} calls without a price`}
                  className="self-center rounded-sm text-warning-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <TriangleAlert className="size-4" />
                </button>
              </TooltipTrigger>
              <TooltipContent>{total.unpricedCalls.toLocaleString()} calls without a price</TooltipContent>
            </Tooltip>
          )}
        </span>
        {limit !== null && (
          <span className="flex items-center gap-3">
            <span aria-hidden="true" className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
              <span
                style={{ width: `${Math.min(100, share * 100)}%` }}
                className={cn('block h-full rounded-full transition-[width] duration-500', fill)}
              />
            </span>
            <span className="text-xs text-muted-foreground tabular-nums">{pct(spent, limit)}%</span>
          </span>
        )}
      </div>
      {results.aiOrders > 0 && (
        <div className="flex flex-col gap-1 sm:items-end">
          <span className="text-xs text-muted-foreground">AI orders</span>
          <span data-testid="usage-orders" className="text-lg font-semibold text-foreground tabular-nums">
            {results.aiOrders.toLocaleString()}
          </span>
          <span className="text-xs text-muted-foreground tabular-nums">
            {formatMoneyTotals(results.sales, results.currency, (n, c) => formatMoney(Math.round(n), c))}
          </span>
        </div>
      )}
    </section>
  )
}

/** Where the money went: one switch for a small daily strip and the list under it, in the same colours. */
function WhereItWent({
  data,
  by,
  onBy,
  onPrice,
}: {
  data: AiUsageReport
  by: By
  onBy: (by: By) => void
  onPrice: (model: AiUsageModel) => void
}) {
  const { series, rows } = splitSeries(data, by === 'top' ? 'agent' : by)
  return (
    <section aria-label="Where it went" className="flex min-w-0 flex-col gap-5">
      <ViewTabs label="By" value={by} onChange={onBy} tabs={BY} className="self-start" />
      {data.total.calls === 0 ? (
        <p className="text-muted-foreground">No AI use in this period.</p>
      ) : by === 'top' ? (
        <TopCosts top={data.top} />
      ) : (
        <>
          <DailyStrip label={`AI spend per day by ${by}`} rows={rows} series={series} />
          {by === 'agent' ? (
            <AgentList data={data} series={series} />
          ) : by === 'channel' ? (
            <ChannelList data={data} series={series} />
          ) : (
            <ModelList data={data} series={series} onPrice={onPrice} />
          )}
        </>
      )}
    </section>
  )
}
