import type { TodayData, TodayItem, TodayKind } from '@omni/shared'
import { formatMoney } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { format, formatDistanceToNowStrict, isToday } from 'date-fns'
import { ChevronRight } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Skeleton } from '@/components/ui/skeleton'
import { todayQuery } from '@/lib/api'
import { cn } from '@/lib/utils'
import { runTodayAction } from './act'
import { GroupApprove, GroupChips } from './group-approve'
import { BookingsToday, Demand, Themes } from './insights'

/** How many items show before "N more": the few that matter most today. */
const TOP = 5

const CHIP: Record<TodayKind, { label: string; className: string }> = {
  money: { label: 'Money', className: 'bg-primary/10 text-primary' },
  order: { label: 'Order', className: 'bg-muted text-muted-foreground' },
  question: { label: 'Question', className: 'bg-blue-500/10 text-blue-700 dark:text-blue-300' },
  post: { label: 'Post', className: 'bg-violet-500/10 text-violet-700 dark:text-violet-300' },
  change: { label: 'Change', className: 'bg-muted text-muted-foreground' },
  return: { label: 'Return', className: 'bg-muted text-muted-foreground' },
  draft: { label: 'Draft', className: 'bg-muted text-muted-foreground' },
  action: { label: 'Action', className: 'bg-muted text-muted-foreground' },
  handed_over: { label: 'Handed over', className: 'bg-muted text-muted-foreground' },
  test: { label: 'Test', className: 'bg-warning/15 text-warning-foreground' },
  review: { label: 'Review', className: 'bg-warning/15 text-warning-foreground' },
}

/**
 * Today: one list of everything waiting for a person (asks, questions, posts, orders, chats handed over), ranked by
 * what's at stake and what closes first, each with one button; then how the shop did since yesterday.
 */
export function TodayPage() {
  const { data, isPending } = useQuery(todayQuery)
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto text-[13px]">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b px-4 md:px-6">
        <h1 className="text-[15px] font-semibold tracking-[-0.01em] text-foreground">Today</h1>
        <span className="text-xs text-muted-foreground">{format(new Date(), 'EEEE, d MMMM')}</span>
        <span className="flex-1" />
        <Button size="sm" variant="outline" asChild>
          <Link to="/ai-day">Open AI’s day</Link>
        </Button>
      </header>
      {isPending || !data ? (
        <div className="flex flex-col gap-4 px-4 py-5 md:px-6">
          <Skeleton className="h-6 w-2/3 rounded-md" />
          <Skeleton className="h-64 rounded-xl" />
          <Skeleton className="h-20 rounded-xl" />
        </div>
      ) : (
        <div className="flex flex-1 flex-wrap">
          <div className="flex min-w-0 flex-[1.5_1_520px] flex-col gap-6 px-4 pt-5 pb-10 md:px-6">
            <Sentence data={data} />
            <Needs items={data.needs} />
            <Numbers data={data} />
          </div>
          {(data.demand.asked > 0 || data.themes?.items.length || data.bookings.length > 0) && (
            <aside className="flex min-w-0 flex-[1_1_320px] flex-col gap-6 border-l bg-muted/20 px-4 pt-5 pb-10 md:px-6">
              <BookingsToday items={data.bookings} />
              <Demand demand={data.demand} />
              <Themes themes={data.themes} />
            </aside>
          )}
        </div>
      )}
    </div>
  )
}

/** How the shop is doing in one line: sold since yesterday against the same hours a week ago, and what closes today. */
function Sentence({ data }: { data: TodayData }) {
  const { total, weekAgo, currency } = data.sold
  const change = weekAgo > 0 ? Math.round(((total - weekAgo) / weekAgo) * 100) : null
  const closing = data.needs.filter((n) => n.dueAt && isToday(new Date(n.dueAt))).length
  const lastWeek = format(new Date(Date.now() - 7 * 86_400_000), 'EEEE')
  return (
    <p className="text-[15px] leading-relaxed text-foreground">
      {total > 0 ? (
        <>
          <b className="font-semibold">{formatMoney(total, currency)}</b> sold since yesterday
          {change !== null &&
            change !== 0 &&
            `, ${change > 0 ? 'up' : 'down'} ${Math.abs(change)}% on last ${lastWeek}`}
          .
        </>
      ) : (
        'No sales since yesterday yet.'
      )}{' '}
      {closing > 0 && (
        <span className="text-muted-foreground">
          {closing} {closing === 1 ? 'thing closes' : 'things close'} today.
        </span>
      )}
    </p>
  )
}

/** When it closes, in a few words: "Expires in 5 h", or a post's time ("6 PM today"). */
function due(item: TodayItem) {
  if (!item.dueAt)
    return item.kind === 'handed_over' ? `Waiting ${formatDistanceToNowStrict(new Date(item.since))}` : null
  const at = new Date(item.dueAt)
  if (item.kind === 'post') return isToday(at) ? `${format(at, 'h a')} today` : format(at, 'd MMM, h a')
  return `Expires in ${formatDistanceToNowStrict(at)}`
}

function Needs({ items }: { items: TodayItem[] }) {
  const [all, setAll] = useState(false)
  const [group, setGroup] = useState<TodayKind | null>(null)
  const shown = all ? items : items.slice(0, TOP)
  return (
    <section aria-labelledby="needs-you" className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="needs-you" className="text-[11px] font-semibold tracking-[0.04em] text-primary uppercase">
          Needs you · {items.length}
        </h2>
        {!group && <GroupChips items={items} onPick={setGroup} />}
      </div>
      {group ? (
        <GroupApprove kind={group} items={items} onClose={() => setGroup(null)} />
      ) : items.length === 0 ? (
        <p className="rounded-lg border px-3.5 py-3 text-muted-foreground">Nothing waits for you right now.</p>
      ) : (
        <ol className="flex flex-col gap-1.5">
          {shown.map((item) => (
            <Row key={item.id} item={item} />
          ))}
        </ol>
      )}
      {!group && !all && items.length > TOP && (
        <button
          type="button"
          onClick={() => setAll(true)}
          className="flex items-center gap-1 self-start py-1 text-xs text-muted-foreground hover:text-foreground"
        >
          {items.length - TOP} more <ChevronRight className="size-3.5" />
        </button>
      )}
    </section>
  )
}

function Row({ item }: { item: TodayItem }) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const chip = CHIP[item.kind]
  const act = useMutation({
    mutationFn: (answer?: string) => runTodayAction(item, answer),
    onSuccess: (done) => {
      if (done) toast.success(done)
      void queryClient.invalidateQueries({ queryKey: todayQuery.queryKey })
    },
    onError: (err) => {
      toast.error(err.message)
      void queryClient.invalidateQueries({ queryKey: todayQuery.queryKey })
    },
  })
  const action = item.action
  const money = item.amount != null && item.currency ? formatMoney(item.amount, item.currency) : null
  const when = due(item)
  const primary = item.risk === 'high' ? 'default' : 'secondary'
  return (
    <li
      className={cn(
        'flex flex-wrap items-center gap-3 rounded-lg border px-3.5 py-2.5',
        item.risk === 'high' && 'border-primary/25 bg-primary/5',
      )}
    >
      <div className="min-w-0 flex-[1_1_18rem]">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className={cn('rounded px-1.5 py-px text-[11px] font-medium', chip.className)}>{chip.label}</span>
          {item.href ? (
            <Link to={item.href} className="truncate font-medium text-foreground hover:underline">
              {item.title}
            </Link>
          ) : (
            <span className="truncate font-medium text-foreground">{item.title}</span>
          )}
        </div>
        {item.detail && <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{item.detail}</p>}
        {item.rule && (
          <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">
            Following {item.rule.skill}, line {item.rule.line}: “{item.rule.text}”
          </p>
        )}
      </div>
      <div className="min-w-24 text-right">
        {money && <div className="font-medium text-foreground tabular-nums">{money}</div>}
        {when && <div className="text-[11.5px] text-muted-foreground">{when}</div>}
      </div>
      {action.do === 'open' ? (
        <Button size="sm" variant="outline" onClick={() => void navigate({ to: action.href })}>
          {action.label}
        </Button>
      ) : item.action.do === 'answer' && item.action.options.length ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant={primary} disabled={act.isPending}>
              {item.action.label}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {item.action.options.map((o) => (
              <DropdownMenuItem key={o} onSelect={() => act.mutate(o)}>
                {o}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : item.action.do === 'answer' ? (
        <Button size="sm" variant="outline" onClick={() => void navigate({ to: item.href ?? '/assistant' })}>
          Answer
        </Button>
      ) : (
        <Button size="sm" variant={primary} disabled={act.isPending} onClick={() => act.mutate(undefined)}>
          {item.action.label}
        </Button>
      )}
    </li>
  )
}

/** Since yesterday, with zeros left out (and named, so the owner knows they weren't forgotten). */
function Numbers({ data }: { data: TodayData }) {
  if (data.numbers.length === 0) return null
  return (
    <section aria-labelledby="since-yesterday" className="flex flex-col gap-2">
      <h2 id="since-yesterday" className="text-[11px] font-semibold tracking-[0.04em] text-muted-foreground uppercase">
        Since yesterday
      </h2>
      <div className="flex flex-wrap gap-2">
        {data.numbers.map((n) => (
          <div key={n.key} className="flex-[1_1_8rem] rounded-lg border px-3 py-2.5">
            <div className="text-[11.5px] text-muted-foreground">{n.label}</div>
            <div className="mt-0.5 text-[17px] font-semibold text-foreground tabular-nums">{n.value}</div>
            {n.note && <div className="text-[11.5px] text-muted-foreground">{n.note}</div>}
          </div>
        ))}
      </div>
      {data.hidden.length > 0 && (
        <p className="text-[11.5px] text-muted-foreground">
          {data.hidden.join(', ')} {data.hidden.length === 1 ? 'was' : 'were'} zero, so{' '}
          {data.hidden.length === 1 ? 'it’s' : 'they’re'} hidden.
        </p>
      )}
    </section>
  )
}
