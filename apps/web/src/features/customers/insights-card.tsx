import { CUSTOMER_STAGE_LABELS, type CustomerInsights, type CustomerStage, formatMoney } from '@harbor/shared'
import { useQuery } from '@tanstack/react-query'
import { differenceInCalendarDays, format } from 'date-fns'
import { Star } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { contactInsightsQuery } from '@/lib/api'
import { cn } from '@/lib/utils'

export const STAGE_DOT: Record<CustomerStage, string> = {
  new: 'bg-foreground/60',
  regular: 'bg-success',
  one_time: 'bg-muted-foreground/50',
  at_risk: 'bg-warning',
  lapsed: 'bg-muted-foreground/50',
  window_shopper: 'bg-muted-foreground/50',
  lead: 'bg-muted-foreground/30',
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

const daysAgo = (iso: string) => differenceInCalendarDays(new Date(), new Date(iso))

function ago(iso: string) {
  const days = daysAgo(iso)
  if (days <= 0) return 'today'
  if (days === 1) return 'yesterday'
  if (days < 45) return `${days} days ago`
  if (days < 365) return `${Math.round(days / 30)} months ago`
  return format(new Date(iso), 'MMM yyyy')
}

/** "NPR 42K": stat tiles have little room; small amounts stay exact. */
function money(amount: number, currency: string) {
  if (amount < 10_000) return formatMoney(amount, currency)
  return `${currency} ${new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(amount)}`
}

/** Plain-language reason for the stage, from the customer's own numbers. */
function whyStage(i: CustomerInsights) {
  const gap = i.gapDays ? Math.round(i.gapDays) : null
  const since = i.lastOrderAt ? daysAgo(i.lastOrderAt) : null
  switch (i.stage) {
    case 'new':
      return 'Their first order was recent.'
    case 'regular':
      return gap ? `Buys about every ${gap} days and is on time.` : 'Buys regularly.'
    case 'one_time':
      return `Bought once, ${since} days ago.`
    case 'at_risk':
      return gap
        ? `Usually buys every ${gap} days; the last order was ${since} days ago.`
        : `Bought once, ${since} days ago, and has not come back.`
    case 'lapsed':
      return `No order for ${since} days${gap ? `, though they used to buy every ${gap} days` : ''}.`
    case 'window_shopper':
      return `Has written ${i.messages} messages but never ordered.`
    case 'lead':
      return 'Has not ordered yet.'
  }
}

/** Stage and VIP under the customer's name; hover for why. */
export function StageBadges({ contactId }: { contactId: string }) {
  const { data: i } = useQuery(contactInsightsQuery(contactId))
  if (!i) return null
  return (
    <Tooltip>
      <TooltipTrigger className="flex w-fit items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground">
        <span className={cn('size-1.5 rounded-full', STAGE_DOT[i.stage])} />
        {CUSTOMER_STAGE_LABELS[i.stage]}
        {i.vip && (
          <span className="ms-0.5 flex items-center gap-0.5 font-medium text-warning-foreground">
            <Star className="size-3 fill-current" />
            VIP
          </span>
        )}
      </TooltipTrigger>
      <TooltipContent className="max-w-60">
        {whyStage(i)}
        {i.vip && i.spendPercentile !== null && ` Spends more than ${Math.round(i.spendPercentile * 100)}% of buyers.`}
      </TooltipContent>
    </Tooltip>
  )
}

/**
 * The customer's buying, shaped by how much there is to say: a line before the first order, a sentence after
 * it, and numbers with their buying rhythm once they come back. The AI reads the same facts.
 */
export function BuyingSummary({ contactId }: { contactId: string }) {
  const { data: i } = useQuery(contactInsightsQuery(contactId))
  if (!i) return null

  if (i.orders === 0) {
    return i.messages > 0 ? (
      <p className="text-xs text-muted-foreground">
        No orders yet · {i.messages} message{i.messages === 1 ? '' : 's'}
      </p>
    ) : null
  }

  const liked = [...i.topCategories, ...i.topProducts].map((x) => x.name)
  const picks = i.topOptions.map((x) => x.name)

  if (i.orders === 1) {
    return (
      <p className="text-[13px] leading-relaxed">
        <span className="text-muted-foreground">First order {i.lastOrderAt ? ago(i.lastOrderAt) : ''}</span>
        {' · '}
        <span className="font-medium tabular-nums">{formatMoney(i.totalSpent, i.currency)}</span>
        {liked[0] && <> · {liked[0]}</>}
        {picks.length > 0 && <span className="text-muted-foreground"> ({picks.join(', ')})</span>}
      </p>
    )
  }

  const habits = [
    i.codShare !== null && i.codShare >= 0.6 && 'usually cash on delivery',
    i.codShare !== null && i.codShare <= 0.2 && 'pays online',
    i.busyMonths.length > 0 && `buys most in ${i.busyMonths.map((m) => MONTHS[m - 1]).join(' and ')}`,
    i.cancelled > 0 && `${i.cancelled} cancelled`,
  ].filter((h): h is string => Boolean(h))

  return (
    <div className="flex flex-col gap-3">
      <dl className="grid grid-cols-3 divide-x rounded-lg border">
        <Stat label="Orders" value={String(i.orders)} />
        <Stat label="Spent" value={money(i.totalSpent, i.currency)} />
        <Stat label="Last order" value={i.lastOrderAt ? ago(i.lastOrderAt) : '—'} />
      </dl>
      <Rhythm insights={i} />
      {(liked.length > 0 || picks.length > 0) && (
        <p className="text-[13px] leading-relaxed">
          <span className="text-muted-foreground">Likes </span>
          {liked.slice(0, 3).join(', ')}
          {picks.length > 0 && <span className="text-muted-foreground"> · usually {picks.slice(0, 3).join(', ')}</span>}
        </p>
      )}
      {habits.length > 0 && (
        <p className="text-xs text-muted-foreground first-letter:uppercase">{habits.join(' · ')}</p>
      )}
    </div>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 px-3 py-2">
      <dt className="text-[11px] text-muted-foreground">{label}</dt>
      <dd className="truncate text-sm font-semibold tabular-nums">{value}</dd>
    </div>
  )
}

/**
 * Their orders on a line ending at their next expected order (hollow), with today marked. Only shown from two
 * orders, when there is a rhythm to see.
 */
function Rhythm({ insights: i }: { insights: CustomerInsights }) {
  const dates = i.orderDates.map((d) => new Date(d).getTime())
  const now = Date.now()
  const due = i.nextDueAt ? new Date(i.nextDueAt).getTime() : null
  const start = Math.min(...dates)
  const end = Math.max(now, due ?? now)
  const x = (t: number) => 3 + ((t - start) / (end - start || 1)) * 94
  const gap = i.gapDays ? Math.round(i.gapDays) : null
  const late = due !== null && due < now ? differenceInCalendarDays(now, due) : null

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="text-muted-foreground">
          {gap ? (
            <>
              Buys every <span className="font-medium text-foreground">~{gap} days</span>
            </>
          ) : (
            'Buying rhythm'
          )}
          {i.rhythm === 'early' && ' (early guess)'}
        </span>
        {due !== null && (
          <span className={cn('tabular-nums', late ? 'font-medium text-warning-foreground' : 'text-muted-foreground')}>
            {late ? `${late} days late` : `next ~${format(due, 'd MMM')}`}
          </span>
        )}
      </div>
      <div
        className="relative h-5"
        role="img"
        aria-label={`${i.orders} orders${gap ? `, about every ${gap} days` : ''}`}
      >
        <div className="absolute inset-x-0 top-1/2 h-px bg-border" />
        {dates.map((t) => (
          <Tooltip key={t}>
            <TooltipTrigger
              aria-label={`Order on ${format(t, 'd MMM yyyy')}`}
              className="absolute top-1/2 flex size-5 -translate-x-1/2 -translate-y-1/2 items-center justify-center"
              style={{ left: `${x(t)}%` }}
            >
              <span className="size-2 rounded-full bg-primary ring-2 ring-background" />
            </TooltipTrigger>
            <TooltipContent>Order · {format(t, 'd MMM yyyy')}</TooltipContent>
          </Tooltip>
        ))}
        {due !== null && (
          <Tooltip>
            <TooltipTrigger
              aria-label={`Next order expected around ${format(due, 'd MMM')}`}
              className="absolute top-1/2 flex size-5 -translate-x-1/2 -translate-y-1/2 items-center justify-center"
              style={{ left: `${x(due)}%` }}
            >
              <span
                className={cn(
                  'size-2 rounded-full border-[1.5px] bg-background',
                  late ? 'border-warning' : 'border-primary',
                )}
              />
            </TooltipTrigger>
            <TooltipContent>
              Expected around {format(due, 'd MMM')}
              {i.rhythm === 'early' ? ' (a guess from two orders)' : ''}
            </TooltipContent>
          </Tooltip>
        )}
        <div
          className="pointer-events-none absolute top-0.5 bottom-0.5 w-px bg-foreground/25"
          style={{ left: `${x(now)}%` }}
        />
      </div>
    </div>
  )
}
