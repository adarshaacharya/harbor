import type { AiDay, AiDayChat, AiDayEvent, AiDayGroup, AiDayNeed, ApprovalKind, HandoverKind } from '@omni/shared'
import { AI_DAY_RANGES, alwaysAllowKeyOf, formatMoney } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getRouteApi, Link, useNavigate } from '@tanstack/react-router'
import { format, isToday } from 'date-fns'
import { Bot, Check, CircleAlert, Megaphone, Package, Wallet } from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { ScrollRow } from '@/components/data/scroll-row'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { ContactAvatar } from '@/features/inbox/channel'
import {
  aiDayQuery,
  approvePost,
  decideApproval,
  markAiDayReviewed,
  removeAllowRule,
  setReviewVerdict,
} from '@/lib/api'
import { cn } from '@/lib/utils'
import { RunBody } from './run'
import { StoryBody } from './story'

const route = getRouteApi('/_authenticated/ai-day/')
const tz = Intl.DateTimeFormat().resolvedOptions().timeZone

/** Wide enough for the side panel to sit beside the page instead of over it. */
function useWide() {
  const query = '(min-width: 1024px)'
  const [wide, setWide] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const list = window.matchMedia(query)
    const change = () => setWide(list.matches)
    list.addEventListener('change', change)
    return () => list.removeEventListener('change', change)
  }, [])
  return wide
}

/** What the side panel shows: a chat's story or a routine run. */
type Opened = { kind: 'chat'; id: string } | { kind: 'run'; id: string }

/**
 * The AI's day across the shop: what it's doing now, the period in one sentence and four numbers, what needs the
 * owner (the fix on each), and one timeline of chats, orders, money, posts and routines. The chat or run picked
 * shows on the right (a sheet on phones).
 */
export function AiDayPage() {
  const { days: picked } = route.useSearch()
  const navigate = useNavigate()
  const wide = useWide()
  // The week by default: a single day is often empty for a small shop.
  const days = picked ?? 7
  const { data, isPending } = useQuery(aiDayQuery(days, tz))
  const [chosen, setChosen] = useState<Opened | null>(null)
  const [closed, setClosed] = useState(false)
  // On wide screens the latest chat's story shows until the owner picks something else or closes it.
  const first = data?.chatList[0]?.conversationId
  const opened: Opened | null = chosen ?? (wide && !closed && first ? { kind: 'chat', id: first } : null)
  const open = (o: Opened) => {
    setChosen(o)
    setClosed(false)
  }
  const close = () => {
    setChosen(null)
    setClosed(true)
  }
  const panel = (o: Opened, onClose: () => void) =>
    o.kind === 'chat' ? (
      <StoryBody key={o.id} conversationId={o.id} days={days} tz={tz} onClose={onClose} />
    ) : (
      <RunBody key={o.id} runId={o.id} onClose={onClose} />
    )

  return (
    <div className="flex min-h-0 flex-1 text-[13px]">
      <div className="flex min-w-0 flex-1 flex-col overflow-y-auto">
        <header className="flex h-12 shrink-0 items-center gap-3 border-b px-4 md:px-6">
          <h1 className="flex-1 text-[15px] font-semibold tracking-[-0.01em] text-foreground">AI’s day</h1>
          {data && <Live live={data.live} />}
          <fieldset aria-label="Period" className="flex rounded-lg bg-muted p-0.5 text-xs">
            {AI_DAY_RANGES.map((d) => (
              <button
                key={d}
                type="button"
                aria-pressed={days === d}
                onClick={() => {
                  setChosen(null)
                  void navigate({ to: '/ai-day', search: d === 7 ? {} : { days: d as 0 | 1 | 30 } })
                }}
                className={cn(
                  'rounded-md px-2.5 py-1 text-muted-foreground hover:text-foreground',
                  days === d && 'bg-background text-foreground shadow-xs',
                )}
              >
                {d === 1 ? 'Today' : d === 0 ? 'Yesterday' : `${d} days`}
              </button>
            ))}
          </fieldset>
        </header>

        {isPending || !data ? (
          <div className="flex flex-col gap-4 px-4 py-5 md:px-6">
            <Skeleton className="h-7 w-2/3 rounded-md" />
            <Skeleton className="h-20 rounded-xl" />
            <Skeleton className="h-60 rounded-xl" />
          </div>
        ) : (
          <div className="flex flex-col gap-6 px-4 pt-5 pb-10 md:px-6">
            <section aria-label="In short" className="flex flex-col gap-3">
              <Sentence day={data} />
              <Tiles day={data} />
            </section>
            <Needs needs={data.needs} onChat={(id) => open({ kind: 'chat', id })} />
            <Timeline day={data} days={days} opened={opened} onOpen={open} />
          </div>
        )}
      </div>

      {wide && opened && <aside className="flex w-95 shrink-0 border-s">{panel(opened, close)}</aside>}
      <Sheet open={!wide && chosen !== null} onOpenChange={(o) => !o && setChosen(null)}>
        <SheetContent className="w-full gap-0 p-0 text-[13px] sm:max-w-md [&>button:last-child]:hidden">
          <SheetTitle className="sr-only">{chosen?.kind === 'run' ? 'Routine run' : 'Chat story'}</SheetTitle>
          {!wide && chosen && panel(chosen, () => setChosen(null))}
        </SheetContent>
      </Sheet>
    </div>
  )
}

/** Right now: in chats, waiting for messages, paused at the AI limit, or off. */
function Live({ live }: { live: AiDay['live'] }) {
  const { dot, text } =
    live.state === 'working'
      ? {
          dot: 'bg-success animate-pulse',
          text: `Working · ${live.chatsNow} ${live.chatsNow === 1 ? 'chat' : 'chats'} now`,
        }
      : live.state === 'idle'
        ? { dot: 'bg-success', text: 'On · waiting for messages' }
        : live.state === 'paused'
          ? { dot: 'bg-warning', text: 'Paused at the AI limit' }
          : { dot: 'bg-muted-foreground/50', text: 'Off' }
  return (
    <span className="hidden items-center gap-1.5 text-xs text-muted-foreground sm:flex">
      <span aria-hidden className={cn('size-1.5 rounded-full', dot)} />
      {text}
    </span>
  )
}

const PERIOD: Record<number, { lead: string; empty: string }> = {
  1: { lead: 'Today', empty: 'No new chats yet today.' },
  0: { lead: 'Yesterday', empty: 'No chats yesterday.' },
  7: { lead: 'This week', empty: 'No chats in the last 7 days.' },
  30: { lead: 'In the last 30 days', empty: 'No chats in the last 30 days.' },
}

/** The period in one sentence. */
function Sentence({ day }: { day: AiDay }) {
  const period = PERIOD[day.days] ?? { lead: '', empty: '' }
  const posted = day.events.filter((e) => e.group === 'posts' && e.title.startsWith('Posted')).length
  const parts: ReactNode[] = []
  if (day.chats > 0)
    parts.push(
      <>
        answered <b className="font-semibold">{day.handledAlone}</b> of {day.chats} chats on its own
      </>,
    )
  if (day.sales.orders > 0)
    parts.push(
      <>
        took <b className="font-semibold">{day.sales.orders}</b> {day.sales.orders === 1 ? 'order' : 'orders'} worth{' '}
        <b className="font-semibold">{formatMoney(day.sales.total, day.sales.currency)}</b>
      </>,
    )
  if (posted > 0) parts.push(<>posted {posted === 1 ? 'once' : `${posted} times`}</>)
  const needs = day.needs.length
  return (
    <p className="max-w-170 text-[17px] leading-[1.55] text-pretty text-foreground">
      {parts.length === 0 ? (
        period.empty
      ) : (
        <>
          {period.lead} the AI{' '}
          {parts.map((p, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a fixed sentence
            <span key={i}>
              {i > 0 && (i === parts.length - 1 ? ' and ' : ', ')}
              {p}
            </span>
          ))}
          .
        </>
      )}{' '}
      {needs > 0 && (
        <span className="text-muted-foreground">
          {needs} {needs === 1 ? 'thing needs' : 'things need'} you.
        </span>
      )}
    </p>
  )
}

function Tiles({ day }: { day: AiDay }) {
  // AI providers bill in US dollars, so AI cost stays in them; US$ keeps it apart from the shop's own money.
  const usd = (n: number) => `US$${n < 1 && n > 0 ? n.toFixed(2) : Math.round(n).toLocaleString('en-US')}`
  const tiles = [
    {
      label: 'Sold by AI',
      value: formatMoney(day.sales.total, day.sales.currency),
      note: `${day.sales.orders} ${day.sales.orders === 1 ? 'order' : 'orders'}`,
      good: day.sales.orders > 0,
    },
    {
      label: 'Chats solved',
      value: `${day.handledAlone} of ${day.chats}`,
      note: day.handedOver ? `${day.handedOver} handed to you` : 'None handed to you',
    },
    {
      label: 'Paid in',
      value: formatMoney(day.paidIn.total, day.paidIn.currency),
      note:
        day.paidIn.slipsChecked > 0
          ? `${day.paidIn.slipsChecked} ${day.paidIn.slipsChecked === 1 ? 'slip' : 'slips'} checked`
          : `${day.paidIn.payments} ${day.paidIn.payments === 1 ? 'payment' : 'payments'}`,
    },
    {
      label: 'AI cost',
      value: `US$${day.costUsd.toFixed(2)}`,
      note:
        day.month.limitUsd !== null
          ? `${usd(day.month.spentUsd)} of ${usd(day.month.limitUsd)} this month`
          : `${usd(day.month.spentUsd)} this month`,
    },
  ]
  return (
    <dl className="grid grid-cols-2 gap-2 md:grid-cols-4">
      {tiles.map((t) => (
        <div key={t.label} className="flex flex-col gap-0.5 rounded-lg border px-3 py-2.5">
          <dt className="text-xs text-muted-foreground">{t.label}</dt>
          <dd className="text-[17px] font-semibold text-foreground tabular-nums">{t.value}</dd>
          <dd className={cn('text-xs text-muted-foreground', t.good && 'text-success-foreground')}>{t.note}</dd>
        </div>
      ))}
    </dl>
  )
}

const TONES = {
  coral: 'bg-primary/12 text-primary',
  red: 'bg-destructive/8 text-destructive',
  amber: 'bg-warning/12 text-warning-foreground',
  blue: 'bg-[#edf2fc] text-[#3d5a9a] dark:bg-[#1f2a40] dark:text-[#9db6ec]',
  ai: 'bg-ai-soft text-ai',
  plain: 'bg-muted text-muted-foreground',
} as const

/** What approving each held action does, as its button says it. */
const APPROVE: Record<ApprovalKind, string> = {
  refund: 'Refund',
  referral_reward: 'Send thank-you',
  payment_link: 'Send link',
  payment_check: 'Money arrived',
  return: 'Accept return',
  order_change: 'Change order',
  nudge: 'Send follow-up',
  custom_action: 'Do it',
  reply: 'Send',
  comment_reply: 'Send reply',
  change: 'Approve',
  question: 'Answer',
}
const HELD_CHIP: Record<ApprovalKind, string> = {
  refund: 'Money',
  referral_reward: 'Money',
  payment_link: 'Money',
  payment_check: 'Money',
  return: 'Return',
  order_change: 'Order',
  nudge: 'Follow-up',
  custom_action: 'Action',
  reply: 'Draft',
  comment_reply: 'Comment',
  change: 'Change',
  question: 'Question',
}
/** Approved this often, an action that doesn't move money asks to run on its own. */
const TRUST_AFTER = 5

/**
 * What needs the owner, most urgent first: money the AI is holding, people waiting, posts to approve, other held
 * actions, then things to look at. Each has its fix on the card; long lists fold.
 */
function Needs({ needs, onChat }: { needs: AiDayNeed[]; onChat: (id: string) => void }) {
  const queryClient = useQueryClient()
  const [all, setAll] = useState(false)
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['ai-day'] })
    void queryClient.invalidateQueries({ queryKey: ['approvals'] })
    void queryClient.invalidateQueries({ queryKey: ['posts'] })
  }
  const fail = (e: Error) => toast.error(e.message)
  const fine = useMutation({ mutationFn: markAiDayReviewed, onSuccess: refresh, onError: fail })
  // A flagged chat's "looks fine" tells the chat review it wasn't a problem, as in the inbox.
  const verdict = useMutation({
    mutationFn: (reviewId: string) => setReviewVerdict(reviewId, 'wrong'),
    onSuccess: refresh,
    onError: fail,
  })
  const approve = useMutation({
    mutationFn: (id: string) => decideApproval(id, true),
    onSuccess: (r) => {
      toast.success(r.done)
      refresh()
    },
    onError: fail,
  })
  const always = useMutation({
    mutationFn: (id: string) => decideApproval(id, true, undefined, { scope: 'agent', days: 30 }),
    onSuccess: (r) => {
      refresh()
      toast.success('Done. It won’t ask for 30 days', {
        action: { label: 'Undo', onClick: () => void (r.ruleId && removeAllowRule(r.ruleId).then(refresh)) },
      })
    },
    onError: fail,
  })
  const post = useMutation({
    mutationFn: (id: string) => approvePost(id),
    onSuccess: () => {
      toast.success('Approved')
      refresh()
    },
    onError: fail,
  })

  if (needs.length === 0) {
    return (
      <section aria-labelledby="needs" className="flex items-center gap-2 text-muted-foreground">
        <Check className="size-4 text-success" />
        <h2 id="needs">Nothing needs you.</h2>
      </section>
    )
  }
  const shown = all ? needs : needs.slice(0, 5)
  const busy = approve.isPending || always.isPending || post.isPending

  const card = (
    n: AiDayNeed,
  ): { chip: string; tone: keyof typeof TONES; title: string; text: string; actions: ReactNode } => {
    const chat = (id: string, label = 'Open chat') => (
      <Button size="sm" variant="outline" onClick={() => onChat(id)}>
        {label}
      </Button>
    )
    switch (n.kind) {
      case 'approval': {
        const trust = !n.money && alwaysAllowKeyOf(n.approvalKind) && n.approvedBefore >= TRUST_AFTER
        return {
          chip: HELD_CHIP[n.approvalKind],
          tone: n.money ? 'coral' : 'plain',
          title: `${n.name}: ${n.summary}`,
          text: trust
            ? `You approved this ${n.approvedBefore} times. Let the AI do it on its own?`
            : n.money
              ? 'Money always waits for you.'
              : 'Waiting for your OK.',
          actions: (
            <>
              {trust ? (
                <Button size="sm" variant="outline" disabled={busy} onClick={() => always.mutate(n.id)}>
                  Always allow
                </Button>
              ) : (
                chat(n.conversationId)
              )}
              <Button
                size="sm"
                variant={n.money ? 'default' : 'secondary'}
                disabled={busy}
                onClick={() => approve.mutate(n.id)}
              >
                {APPROVE[n.approvalKind]}
              </Button>
            </>
          ),
        }
      }
      case 'waiting':
        return {
          chip: 'Waiting',
          tone: 'coral',
          title: `${n.name} is waiting · ${waited(n.waitingMinutes)}`,
          text: n.reason,
          actions: (
            <>
              {chat(n.conversationId, 'What happened')}
              <Button asChild size="sm" variant="secondary">
                <Link to="/inbox/$conversationId" params={{ conversationId: n.conversationId }}>
                  Reply now
                </Link>
              </Button>
            </>
          ),
        }
      case 'post':
        return {
          chip: 'Post',
          tone: 'ai',
          title: n.title,
          text: [n.scheduledAt ? `Goes out ${whenLabel(n.scheduledAt)}` : 'Goes out when you approve', n.note]
            .filter(Boolean)
            .join('. '),
          actions: (
            <>
              <Button asChild size="sm" variant="outline">
                <Link to="/posts" search={{ post: n.id }}>
                  See post
                </Link>
              </Button>
              <Button size="sm" variant="secondary" disabled={busy} onClick={() => post.mutate(n.id)}>
                Approve
              </Button>
            </>
          ),
        }
      case 'stopped':
        return {
          chip: 'Stopped',
          tone: 'red',
          title: `A reply to ${n.name} was stopped`,
          text: n.sent ? `Sent instead: “${n.sent}”` : `“${n.original}”`,
          actions: (
            <>
              {n.conversationId && chat(n.conversationId, 'What happened')}
              <Button size="sm" variant="ghost" onClick={() => fine.mutate(n.id)}>
                Looks fine
              </Button>
            </>
          ),
        }
      case 'flagged':
        return {
          chip: 'Check',
          tone: 'amber',
          title: `Check the chat with ${n.name}`,
          text: n.summary,
          actions: (
            <>
              {chat(n.conversationId, 'What happened')}
              <Button size="sm" variant="ghost" onClick={() => verdict.mutate(n.id)}>
                Looks fine
              </Button>
            </>
          ),
        }
      case 'gap':
        return {
          chip: 'Didn’t know',
          tone: 'blue',
          title: `“${n.title}”`,
          text: `Asked ${n.count} ${n.count === 1 ? 'time' : 'times'}. Teach it the answer.`,
          actions: (
            <Button asChild size="sm" variant="outline">
              <Link to="/agents/$agentId" params={{ agentId: 'sales' }} search={{ tab: 'memory' }}>
                Teach it
              </Link>
            </Button>
          ),
        }
    }
  }

  return (
    <section aria-labelledby="needs" className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <h2 id="needs" className="flex-1 text-[11px] font-semibold tracking-[0.04em] text-primary uppercase">
          Needs you · {needs.length}
        </h2>
        <Link to="/today" className="text-xs text-muted-foreground hover:text-foreground">
          All on Today →
        </Link>
      </div>
      <ul className="flex flex-col gap-2">
        {shown.map((n) => {
          const c = card(n)
          const money = n.kind === 'approval' && n.money
          return (
            <li
              key={`${n.kind}-${n.id}`}
              className={cn(
                'flex flex-wrap items-start gap-3 rounded-lg border px-3.5 py-3',
                money && 'border-primary/25 bg-primary/[0.035]',
              )}
            >
              <div className="flex min-w-60 flex-1 flex-col gap-1">
                <div className="flex min-w-0 items-center gap-2">
                  <span className={cn('shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-medium', TONES[c.tone])}>
                    {c.chip}
                  </span>
                  <span className="truncate font-medium text-foreground">{c.title}</span>
                </div>
                <p className="line-clamp-2 text-pretty text-muted-foreground">{c.text}</p>
              </div>
              <div className="flex shrink-0 gap-1.5">{c.actions}</div>
            </li>
          )
        })}
      </ul>
      {needs.length > 5 && (
        <button
          type="button"
          onClick={() => setAll((v) => !v)}
          className="self-start text-xs font-medium text-muted-foreground hover:text-foreground"
        >
          {all ? 'Show less' : `Show all ${needs.length}`}
        </button>
      )}
    </section>
  )
}

const waited = (minutes: number) =>
  minutes < 60 ? `${minutes} min` : minutes < 1440 ? `${Math.round(minutes / 60)} h` : `${Math.round(minutes / 1440)} d`

const whenLabel = (iso: string) => {
  const d = new Date(iso)
  return isToday(d) ? `today ${format(d, 'h:mm a')}` : format(d, 'EEE d MMM, h:mm a')
}

type Filter = 'all' | AiDayGroup
const FILTERS: { key: Filter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'chats', label: 'Chats' },
  { key: 'orders', label: 'Orders' },
  { key: 'money', label: 'Money' },
  { key: 'posts', label: 'Posts' },
  { key: 'routines', label: 'Routines' },
]
type ChatFilter = { outcome?: 'sold' | 'handed' | 'quiet'; handover?: HandoverKind }
const OUTCOMES: { key: NonNullable<ChatFilter['outcome']>; label: string }[] = [
  { key: 'sold', label: 'Sold' },
  { key: 'handed', label: 'Handed to you' },
  { key: 'quiet', label: 'Quiet' },
]

type Line = { at: string; chat: AiDayChat; event?: never } | { at: string; event: AiDayEvent; chat?: never }
const PAGE = 30

/** Everything in the period, newest first: chats by how they ended, and the shop's orders, money, posts and runs. */
function Timeline({
  day,
  days,
  opened,
  onOpen,
}: {
  day: AiDay
  days: number
  opened: Opened | null
  onOpen: (o: Opened) => void
}) {
  const [filter, setFilter] = useState<Filter>('all')
  const [chats, setChats] = useState<ChatFilter>({})
  const [all, setAll] = useState(false)
  const lines: Line[] = [
    ...day.chatList.map((chat) => ({ at: chat.at, chat })),
    ...day.events.map((event) => ({ at: event.at, event })),
  ].sort((a, b) => b.at.localeCompare(a.at))
  const groupOf = (l: Line): AiDayGroup => (l.chat ? 'chats' : l.event.group)
  const count = (f: Filter) => (f === 'all' ? lines.length : lines.filter((l) => groupOf(l) === f).length)
  const shown = lines.filter(
    (l) =>
      (filter === 'all' || groupOf(l) === filter) &&
      (!l.chat ||
        filter !== 'chats' ||
        ((!chats.outcome || l.chat.outcome === chats.outcome) &&
          (!chats.handover || l.chat.handover === chats.handover))),
  )
  const visible = all ? shown : shown.slice(0, PAGE)
  const when = (at: string) => format(new Date(at), days <= 1 ? 'h:mm a' : 'd MMM')

  return (
    <section aria-labelledby="done" className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h2 id="done" className="flex-1 text-[11px] font-semibold tracking-[0.04em] text-muted-foreground uppercase">
          What it did
        </h2>
        <ScrollRow role="tablist" aria-label="Show" className="flex gap-1">
          {FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              role="tab"
              aria-selected={filter === f.key}
              onClick={() => {
                setFilter(f.key)
                setChats({})
                setAll(false)
              }}
              className={cn(
                'flex h-6 shrink-0 items-center gap-1 rounded-full border px-2.5 text-xs transition-colors',
                filter === f.key
                  ? 'border-foreground bg-foreground text-background'
                  : 'text-muted-foreground hover:border-foreground/25 hover:text-foreground',
              )}
            >
              {f.label}
              <span className={cn('tabular-nums', filter === f.key ? 'opacity-70' : 'text-muted-foreground')}>
                {count(f.key)}
              </span>
            </button>
          ))}
        </ScrollRow>
      </div>

      {filter === 'chats' && (
        <div className="flex flex-wrap items-center gap-1.5">
          {OUTCOMES.map((o) => (
            <button
              key={o.key}
              type="button"
              aria-pressed={chats.outcome === o.key}
              onClick={() => setChats(chats.outcome === o.key ? {} : { outcome: o.key })}
              className={cn(
                'rounded-full bg-muted px-2.5 py-0.5 text-xs text-foreground hover:bg-accent',
                chats.outcome === o.key && 'bg-foreground text-background hover:bg-foreground/90',
              )}
            >
              {o.label} · {day.chatList.filter((c) => c.outcome === o.key).length}
            </button>
          ))}
          {chats.outcome === 'handed' &&
            day.reasons.map((r) => (
              <button
                key={r.kind}
                type="button"
                aria-pressed={chats.handover === r.kind}
                onClick={() =>
                  setChats({ outcome: 'handed', handover: chats.handover === r.kind ? undefined : r.kind })
                }
                className={cn(
                  'rounded-full border px-2.5 py-0.5 text-xs text-muted-foreground hover:text-foreground',
                  chats.handover === r.kind && 'border-foreground text-foreground',
                )}
              >
                {r.label} · {r.count}
              </button>
            ))}
        </div>
      )}

      {visible.length === 0 ? (
        <p className="rounded-lg border border-dashed px-4 py-6 text-center text-muted-foreground">
          {lines.length === 0 ? (PERIOD[day.days]?.empty ?? 'Nothing yet.') : 'Nothing here.'}
        </p>
      ) : (
        <ol className="flex flex-col divide-y overflow-hidden rounded-lg border">
          {visible.map((l) =>
            l.chat ? (
              <li key={`c-${l.chat.conversationId}`}>
                <ChatRow
                  chat={l.chat}
                  when={when(l.at)}
                  active={opened?.kind === 'chat' && opened.id === l.chat.conversationId}
                  onOpen={() => onOpen({ kind: 'chat', id: l.chat.conversationId })}
                />
              </li>
            ) : (
              <li key={`e-${l.event.id}`}>
                <EventRow
                  event={l.event}
                  when={when(l.at)}
                  active={opened?.kind === 'run' && l.event.opens?.kind === 'run' && opened.id === l.event.opens.runId}
                  onOpen={onOpen}
                />
              </li>
            ),
          )}
        </ol>
      )}
      {shown.length > PAGE && (
        <button
          type="button"
          onClick={() => setAll((v) => !v)}
          className="self-start text-xs font-medium text-muted-foreground hover:text-foreground"
        >
          {all ? 'Show less' : `Show all ${shown.length}`}
        </button>
      )}
    </section>
  )
}

const ROW =
  'grid w-full grid-cols-[28px_minmax(0,1fr)_auto] items-center gap-3 px-3.5 py-2.5 text-start md:grid-cols-[28px_minmax(0,1fr)_150px_64px]'

function ChatRow({
  chat,
  when,
  active,
  onOpen,
}: {
  chat: AiDayChat
  when: string
  active: boolean
  onOpen: () => void
}) {
  return (
    <button type="button" onClick={onOpen} className={cn(ROW, 'hover:bg-accent/40', active && 'bg-accent/70')}>
      <ContactAvatar name={chat.name} channel={chat.channel ?? undefined} size="sm" />
      <span className="flex min-w-0 flex-col">
        <span className="truncate font-medium text-foreground">{chat.name}</span>
        <span className="truncate text-xs text-muted-foreground">{chat.asked || ' '}</span>
      </span>
      <span
        className={cn(
          'hidden text-xs md:line-clamp-2',
          chat.waiting ? 'text-primary' : chat.outcome === 'sold' ? 'text-success-foreground' : 'text-muted-foreground',
        )}
      >
        {chat.buying === 'ready' && chat.outcome !== 'sold' && (
          <span className="me-1.5 rounded-full bg-success/12 px-1.5 py-px text-[11px] font-medium text-success-foreground">
            Ready to buy
          </span>
        )}
        {chat.note}
      </span>
      <span className="text-end text-xs text-muted-foreground tabular-nums">{when}</span>
    </button>
  )
}

const GROUP_ICON = { orders: Package, money: Wallet, posts: Megaphone, routines: Bot } as const

/** An order step, money in, a post or a routine run; a run opens beside the page, the others go to their page. */
function EventRow({
  event,
  when,
  active,
  onOpen,
}: {
  event: AiDayEvent
  when: string
  active: boolean
  onOpen: (o: Opened) => void
}) {
  const Icon = event.tone === 'bad' && event.group === 'routines' ? CircleAlert : GROUP_ICON[event.group]
  const body = (
    <>
      <span
        className={cn(
          'flex size-7 items-center justify-center rounded-full bg-muted text-muted-foreground',
          event.tone === 'bad' && 'bg-destructive/8 text-destructive',
          event.tone === 'good' && 'bg-success/12 text-success-foreground',
        )}
      >
        <Icon className="size-3.5" />
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="truncate font-medium text-foreground">{event.title}</span>
        {event.detail && <span className="truncate text-xs text-muted-foreground">{event.detail}</span>}
      </span>
      <span
        className={cn(
          'hidden truncate text-xs text-muted-foreground md:block',
          event.tone === 'bad' && 'text-destructive',
          event.tone === 'good' && 'text-success-foreground',
        )}
      >
        {event.status}
      </span>
      <span className="text-end text-xs text-muted-foreground tabular-nums">{when}</span>
    </>
  )
  const o = event.opens
  const cls = cn(ROW, 'hover:bg-accent/40', active && 'bg-accent/70')
  if (o?.kind === 'run' || o?.kind === 'chat')
    return (
      <button
        type="button"
        className={cls}
        onClick={() => onOpen(o.kind === 'run' ? { kind: 'run', id: o.runId } : { kind: 'chat', id: o.conversationId })}
      >
        {body}
      </button>
    )
  if (o?.kind === 'order')
    return (
      <Link to="/orders" search={{ status: 'all', order: o.number }} className={cls}>
        {body}
      </Link>
    )
  if (o?.kind === 'post')
    return (
      <Link to="/posts" search={{ tab: 'posts', post: o.postId }} className={cls}>
        {body}
      </Link>
    )
  return <div className={cls}>{body}</div>
}
