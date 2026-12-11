import type { TodayAction, TodayItem, TodayKind } from '@harbor/shared'
import { formatMoney, groupable } from '@harbor/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { format, formatDistanceToNowStrict, isToday } from 'date-fns'
import {
  Check,
  ChevronRight,
  CircleAlert,
  CircleHelp,
  Flag,
  FlaskConical,
  HelpCircle,
  type LucideIcon,
  Megaphone,
  MessageSquareWarning,
  Package,
  PenLine,
  Repeat,
  Undo2,
  UserRound,
  Wallet,
  Zap,
} from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { needsQuery } from '@/lib/api'
import { cn } from '@/lib/utils'
import { runTodayAction } from './act'
import { GROUP, GroupCountdown, groupKinds, words } from './group-approve'

/** How many rows show before "N more": the few that matter most. */
const TOP = 6

const ICON: Record<TodayKind, LucideIcon> = {
  money: Wallet,
  order: Package,
  question: HelpCircle,
  post: Megaphone,
  change: PenLine,
  return: Undo2,
  draft: PenLine,
  action: Zap,
  handed_over: UserRound,
  test: FlaskConical,
  review: MessageSquareWarning,
  stopped: CircleAlert,
  flagged: Flag,
  gap: CircleHelp,
  routine: Repeat,
}

/** About how well the AI did rather than the shop's work: they fold into one row that opens Review. */
const CHECK: TodayKind[] = ['test', 'flagged', 'gap']

/** One row of the list: a single item, a kind approved together, or the AI checks folded into one. */
type Entry =
  | { type: 'one'; item: TodayItem }
  | { type: 'group'; kind: TodayKind; items: TodayItem[] }
  | { type: 'check'; items: TodayItem[] }

/** Same-kind asks fold into one row where the first of them ranked; so do two or more checks. */
function entries(items: TodayItem[]): Entry[] {
  const kinds = groupKinds(items)
  const checks = items.filter((i) => CHECK.includes(i.kind))
  const out: Entry[] = []
  const groups = new Map<TodayKind, Entry & { type: 'group' }>()
  let check: (Entry & { type: 'check' }) | null = null
  for (const item of items) {
    if (kinds.has(item.kind)) {
      const g = groups.get(item.kind)
      if (g) g.items.push(item)
      else {
        const created = { type: 'group' as const, kind: item.kind, items: [item] }
        groups.set(item.kind, created)
        out.push(created)
      }
    } else if (checks.length >= 2 && CHECK.includes(item.kind)) {
      if (check) check.items.push(item)
      else {
        check = { type: 'check', items: [item] }
        out.push(check)
      }
    } else out.push({ type: 'one', item })
  }
  return out
}

/** When it closes, in a few words: "5 h left", a post's time ("6 PM today"), or how long a chat has waited. */
function due(item: TodayItem) {
  if (!item.dueAt) return item.kind === 'handed_over' ? formatDistanceToNowStrict(new Date(item.since)) : null
  const at = new Date(item.dueAt)
  if (item.kind === 'post') return isToday(at) ? `${format(at, 'h a')} today` : format(at, 'd MMM, h a')
  return `${formatDistanceToNowStrict(at)} left`
}

/** All in one currency: their total; otherwise nothing, since money in different currencies isn't added. */
function total(items: TodayItem[]) {
  const currency = items[0]?.currency
  if (!currency || items.some((i) => i.amount == null || i.currency !== currency)) return null
  return formatMoney(
    items.reduce((sum, i) => sum + (i.amount ?? 0), 0),
    currency,
  )
}

/**
 * Needs you: everything waiting on this person, ranked on the server (money and what closes first on top). Asks of
 * one kind fold into a row with one button for all of them; checks on the AI fold into one row for Review.
 */
export function Needs({ items }: { items: TodayItem[] }) {
  const [all, setAll] = useState(false)
  const list = entries(items)
  const shown = all ? list : list.slice(0, TOP)
  return (
    <section aria-labelledby="needs-you" className="flex flex-col gap-2">
      <h2 id="needs-you" className="text-[11px] font-semibold tracking-[0.04em] text-primary uppercase">
        Needs you · {items.length}
      </h2>
      {items.length === 0 ? (
        <p className="flex items-center gap-2 rounded-lg border px-3 py-2.5 text-muted-foreground">
          <Check className="size-4 text-success" />
          Nothing waits for you.
        </p>
      ) : (
        <ol className="flex flex-col divide-y overflow-hidden rounded-lg border">
          {shown.map((e) =>
            e.type === 'one' ? (
              <Row key={e.item.id} item={e.item} />
            ) : e.type === 'group' ? (
              <GroupRow key={`group-${e.kind}`} kind={e.kind} items={e.items} />
            ) : (
              <CheckRow key="check" items={e.items} />
            ),
          )}
        </ol>
      )}
      {!all && list.length > TOP && (
        <button
          type="button"
          onClick={() => setAll(true)}
          className="flex items-center gap-1 self-start py-0.5 text-xs text-muted-foreground hover:text-foreground"
        >
          {list.length - TOP} more <ChevronRight className="size-3.5" />
        </button>
      )}
    </section>
  )
}

function KindIcon({ kind, strong }: { kind: TodayKind; strong?: boolean }) {
  const Icon = ICON[kind]
  return (
    <span
      className={cn(
        'flex size-6 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground',
        strong && 'bg-primary/10 text-primary',
      )}
    >
      <Icon className="size-3.5" />
    </span>
  )
}

/** A row that opens to show what it holds: the chevron and title toggle, the buttons stay on the right. */
function Folded({
  icon,
  title,
  aside,
  actions,
  items,
}: {
  icon: TodayKind
  title: string
  aside: string | null
  actions: React.ReactNode
  items: TodayItem[]
}) {
  const [open, setOpen] = useState(false)
  return (
    <li>
      <div className="flex items-center gap-2 px-3 py-2">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          className="flex min-w-0 flex-1 items-center gap-2.5 text-start"
        >
          <KindIcon kind={icon} />
          <span className="truncate font-medium text-foreground">{title}</span>
          <ChevronRight
            className={cn('size-3.5 shrink-0 text-muted-foreground transition-transform', open && 'rotate-90')}
          />
          {aside && (
            <span className="ms-auto hidden shrink-0 text-muted-foreground tabular-nums sm:block">{aside}</span>
          )}
        </button>
        <div className="flex shrink-0 items-center gap-1">{actions}</div>
      </div>
      {open && (
        <ol className="divide-y border-t bg-muted/30 ps-6">
          {items.map((item) => (
            <Row key={item.id} item={item} nested />
          ))}
        </ol>
      )}
    </li>
  )
}

/** One kind approved together: "Confirm 6 orders" with "Confirm all", then five seconds to undo. */
function GroupRow({ kind, items }: { kind: TodayKind; items: TodayItem[] }) {
  const [pending, setPending] = useState<TodayItem[] | null>(null)
  const ready = items.filter(groupable)
  const verb = GROUP[kind]?.verb ?? 'Approve'
  if (pending)
    return (
      <li>
        <GroupCountdown kind={kind} batch={pending} onUndo={() => setPending(null)} onDone={() => setPending(null)} />
      </li>
    )
  return (
    <Folded
      icon={kind}
      title={`${verb} ${words(kind, items.length)}`}
      aside={total(items)}
      items={items}
      actions={
        <Button size="sm" variant="secondary" onClick={() => setPending(ready)}>
          {verb} {ready.length === items.length ? 'all' : ready.length}
        </Button>
      }
    />
  )
}

/** Broken tests, flagged chats and questions it couldn't answer: one row, opened in Review. */
function CheckRow({ items }: { items: TodayItem[] }) {
  return (
    <Folded
      icon="flagged"
      title={`${items.length} to check`}
      aside={null}
      items={items}
      actions={
        <Button size="sm" variant="outline" asChild>
          <Link to="/review">Review</Link>
        </Button>
      }
    />
  )
}

function Row({ item, nested }: { item: TodayItem; nested?: boolean }) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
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
  const high = item.risk === 'high'
  const primary = high ? 'default' : 'secondary'
  return (
    <li className={cn('flex items-center gap-2 px-3 py-2', high && 'bg-primary/5')}>
      <div className="flex min-w-0 flex-1 items-center gap-2.5" title={item.detail ?? undefined}>
        {!nested && <KindIcon kind={item.kind} strong={high} />}
        {item.href ? (
          <Link to={item.href} className="truncate font-medium text-foreground hover:underline">
            {item.title}
          </Link>
        ) : (
          <span className="truncate font-medium text-foreground">{item.title}</span>
        )}
        {(money || when) && (
          <span className="ms-auto hidden shrink-0 text-muted-foreground tabular-nums sm:block">
            {[money && !item.title.includes(money) ? money : null, when].filter(Boolean).join(' · ')}
          </span>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {item.more.map((m) => (
          <Button
            key={m.do}
            size="sm"
            variant="ghost"
            className="hidden sm:inline-flex"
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
