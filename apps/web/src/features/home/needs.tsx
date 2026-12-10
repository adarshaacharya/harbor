import type { TodayAction, TodayItem, TodayKind } from '@harbor/shared'
import { formatMoney } from '@harbor/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { format, formatDistanceToNowStrict, isToday } from 'date-fns'
import { Check, ChevronRight } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { needsQuery } from '@/lib/api'
import { cn } from '@/lib/utils'
import { runTodayAction } from './act'
import { GroupApprove, GroupChips } from './group-approve'

/** How many items show before "N more": the few that matter most. */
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
  handed_over: { label: 'Waiting', className: 'bg-primary/10 text-primary' },
  test: { label: 'Test', className: 'bg-warning/15 text-warning-foreground' },
  review: { label: 'Review', className: 'bg-warning/15 text-warning-foreground' },
  stopped: { label: 'Stopped', className: 'bg-destructive/8 text-destructive' },
  flagged: { label: 'Check', className: 'bg-warning/15 text-warning-foreground' },
  gap: { label: 'Didn’t know', className: 'bg-blue-500/10 text-blue-700 dark:text-blue-300' },
  routine: { label: 'Routine', className: 'bg-muted text-muted-foreground' },
}

/** When it closes, in a few words: "Expires in 5 h", a post's time ("6 PM today"), or how long a chat has waited. */
function due(item: TodayItem) {
  if (!item.dueAt)
    return item.kind === 'handed_over' ? `Waiting ${formatDistanceToNowStrict(new Date(item.since))}` : null
  const at = new Date(item.dueAt)
  if (item.kind === 'post') return isToday(at) ? `${format(at, 'h a')} today` : format(at, 'd MMM, h a')
  return `Expires in ${formatDistanceToNowStrict(at)}`
}

/**
 * Needs you: one list of everything waiting on this person, ranked on the server (money and what closes first on
 * top), each with its button; same-kind asks approve together.
 */
export function Needs({ items }: { items: TodayItem[] }) {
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
        <p className="flex items-center gap-2 rounded-lg border px-3.5 py-3 text-muted-foreground">
          <Check className="size-4 text-success" />
          Nothing waits for you right now.
        </p>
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
    mutationFn: ({ action, answer }: { action: TodayAction; answer?: string }) => runTodayAction(action, answer),
    onSuccess: (done) => {
      if (done) toast.success(done)
      void queryClient.invalidateQueries({ queryKey: needsQuery.queryKey })
    },
    onError: (err) => {
      toast.error(err.message)
      void queryClient.invalidateQueries({ queryKey: needsQuery.queryKey })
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
      {(money || when) && (
        <div className="min-w-24 text-right">
          {money && <div className="font-medium text-foreground tabular-nums">{money}</div>}
          {when && <div className="text-[11.5px] text-muted-foreground">{when}</div>}
        </div>
      )}
      <div className="flex shrink-0 items-center gap-1">
        {item.more.map((m) => (
          <Button
            key={m.do}
            size="sm"
            variant="ghost"
            disabled={act.isPending}
            onClick={() => act.mutate({ action: m })}
          >
            {m.label}
          </Button>
        ))}
        {action.do === 'open' ? (
          <Button size="sm" variant="outline" onClick={() => void navigate({ to: action.href })}>
            {action.label}
          </Button>
        ) : action.do === 'answer' && action.options.length ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant={primary} disabled={act.isPending}>
                {action.label}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {action.options.map((o) => (
                <DropdownMenuItem key={o} onSelect={() => act.mutate({ action, answer: o })}>
                  {o}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : action.do === 'answer' ? (
          <Button size="sm" variant="outline" onClick={() => void navigate({ to: item.href ?? '/assistant' })}>
            Answer
          </Button>
        ) : (
          <Button size="sm" variant={primary} disabled={act.isPending} onClick={() => act.mutate({ action })}>
            {action.label}
          </Button>
        )}
      </div>
    </li>
  )
}
