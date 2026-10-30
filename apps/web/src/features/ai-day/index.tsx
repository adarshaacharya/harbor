import type { AiDay, AiDayItem, AiDayNeed, Channel } from '@omni/shared'
import { AI_DAY_RANGES, formatMoney } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getRouteApi, Link, useNavigate } from '@tanstack/react-router'
import { format, formatDistanceToNowStrict } from 'date-fns'
import {
  Bot,
  CircleHelp,
  CircleMinus,
  type LucideIcon,
  MessageSquare,
  Send,
  ShieldAlert,
  ShoppingBag,
  UserRoundCheck,
} from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { channelMeta } from '@/features/inbox/channel'
import { aiDayQuery, markAiDayReviewed, setReviewVerdict } from '@/lib/api'
import { cn } from '@/lib/utils'
import { StorySheet } from './story'

const route = getRouteApi('/_authenticated/ai-day/')

const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
const _todayIn = () => format(new Date(), 'yyyy-MM-dd')

type Filter = 'all' | 'sales' | 'handovers'
const FILTERS: { key: Filter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'sales', label: 'Sales' },
  { key: 'handovers', label: 'Handovers' },
]

/** What the AI did on one day: a sentence, four numbers, what needs the owner, why it handed over, its day. */
export function AiDayPage() {
  const { days: picked } = route.useSearch()
  const navigate = useNavigate()
  const days = picked ?? 1
  const { data, isPending } = useQuery(aiDayQuery(days, tz))
  const [filter, setFilter] = useState<Filter>('all')
  const [story, setStory] = useState<string | null>(null)

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto text-[13px]">
      <header className="flex h-14 shrink-0 items-center gap-3 px-4 md:px-6">
        <h1 className="flex-1 text-[17px] font-semibold tracking-[-0.01em] text-foreground">AI’s day</h1>
        <fieldset aria-label="Period" className="flex rounded-lg bg-muted p-0.5 text-xs">
          {AI_DAY_RANGES.map((d) => (
            <button
              key={d}
              type="button"
              aria-pressed={days === d}
              onClick={() => void navigate({ to: '/ai-day', search: d === 1 ? {} : { days: d as 7 | 30 } })}
              className={cn(
                'rounded-md px-2.5 py-1 text-muted-foreground hover:text-foreground',
                days === d && 'bg-background text-foreground shadow-xs',
              )}
            >
              {d === 1 ? 'Today' : `${d} days`}
            </button>
          ))}
        </fieldset>
      </header>

      <div className="grid items-start gap-8 px-4 pt-2 pb-10 md:px-6 lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-10">
        <main className="flex min-w-0 flex-col gap-7">
          {isPending || !data ? (
            <>
              <Skeleton className="h-7 w-3/4 rounded-md" />
              <Skeleton className="h-22 rounded-xl" />
              <Skeleton className="h-32 rounded-xl" />
            </>
          ) : (
            <>
              <Sentence day={data} />
              <Numbers day={data} onFilter={setFilter} />
              <Needs needs={data.needs} onStory={setStory} />
              {data.reasons.length > 0 && (
                <section className="flex flex-col gap-2.5">
                  <h2 className="text-[13px] font-semibold text-foreground">Why it handed over</h2>
                  <div className="flex flex-wrap gap-2">
                    {data.reasons.map((r) => (
                      <button
                        key={r.kind}
                        type="button"
                        onClick={() => setFilter('handovers')}
                        className="rounded-full border px-3 py-1 text-xs text-foreground hover:bg-accent"
                      >
                        {r.label} <span className="text-muted-foreground">{r.count}</span>
                      </button>
                    ))}
                  </div>
                </section>
              )}
            </>
          )}
        </main>

        <aside className="flex flex-col gap-3 lg:border-s lg:ps-10">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-[13px] font-semibold text-foreground">
              {days === 1 ? 'The AI’s day' : 'What the AI did'}
            </h2>
            <div className="flex rounded-lg bg-muted p-0.5 text-xs">
              {FILTERS.map((f) => (
                <button
                  key={f.key}
                  type="button"
                  aria-pressed={filter === f.key}
                  onClick={() => setFilter(f.key)}
                  className={cn(
                    'rounded-md px-2 py-1 text-muted-foreground hover:text-foreground',
                    filter === f.key && 'bg-background text-foreground shadow-xs',
                  )}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>
          <Timeline items={data?.timeline ?? []} filter={filter} loading={isPending} days={days} onStory={setStory} />
        </aside>
      </div>
      <StorySheet conversationId={story} days={days} tz={tz} onClose={() => setStory(null)} />
    </div>
  )
}

const PERIOD: Record<number, { lead: string; empty: string }> = {
  1: { lead: 'Today', empty: 'No new chats yet today.' },
  7: { lead: 'This week', empty: 'No chats in the last 7 days.' },
  30: { lead: 'In the last 30 days', empty: 'No chats in the last 30 days.' },
}

function Sentence({ day }: { day: AiDay }) {
  const period = PERIOD[day.days] ?? PERIOD[1]
  const needs = day.needs.length
  const needLine =
    needs > 0 ? (
      <span className="text-primary">
        {needs} {needs === 1 ? 'thing needs' : 'things need'} you.
      </span>
    ) : (
      <span className="text-muted-foreground">Nothing needs you.</span>
    )
  if (day.chats === 0) {
    return (
      <p className="text-lg leading-relaxed text-foreground">
        {period?.empty} {needs > 0 && needLine}
      </p>
    )
  }
  return (
    <p className="max-w-160 text-lg leading-relaxed tracking-[-0.01em] text-pretty text-foreground">
      {period?.lead} the AI answered{' '}
      <b className="font-semibold">
        {day.handledAlone} of {day.chats} {day.chats === 1 ? 'chat' : 'chats'}
      </b>{' '}
      on its own
      {day.sales.orders > 0 ? (
        <>
          {' '}
          and sold <b className="font-semibold">{formatMoney(day.sales.total, day.sales.currency)}</b>
        </>
      ) : null}
      . {needLine}
    </p>
  )
}

function Numbers({ day, onFilter }: { day: AiDay; onFilter: (f: Filter) => void }) {
  const share = day.chats ? Math.round((day.handledAlone / day.chats) * 100) : 0
  const top = day.reasons[0]
  const tiles = [
    {
      label: 'Handled alone',
      value: (
        <>
          {day.handledAlone} <span className="text-[13px] font-medium text-muted-foreground">of {day.chats}</span>
        </>
      ),
      hint: day.chats ? `${share}% of chats` : 'No chats yet',
    },
    {
      label: 'Handed to you',
      value: day.handedOver,
      hint: top ? `Most: ${top.label[0]?.toLowerCase()}${top.label.slice(1)}` : 'None',
      onClick: () => onFilter('handovers'),
    },
    {
      label: 'Sales by AI',
      value: formatMoney(day.sales.total, day.sales.currency),
      hint: `${day.sales.orders} ${day.sales.orders === 1 ? 'order' : 'orders'} · ${day.sales.confirmed} confirmed`,
      onClick: () => onFilter('sales'),
    },
    {
      label: 'AI cost',
      value: `$${day.costUsd.toFixed(2)}`,
      hint: day.chats ? `$${(day.costUsd / day.chats).toFixed(3)} a chat` : '—',
    },
  ]
  return (
    <div className="grid grid-cols-2 overflow-hidden rounded-xl border md:grid-cols-4">
      {tiles.map((t, i) => {
        const body = (
          <>
            <span className="text-xs text-muted-foreground">{t.label}</span>
            <span className="text-[22px] font-semibold tracking-[-0.02em] text-foreground tabular-nums">{t.value}</span>
            <span className="truncate text-xs text-muted-foreground">{t.hint}</span>
          </>
        )
        const cls = cn(
          'flex min-w-0 flex-col gap-1 px-4 py-3.5 text-start',
          i % 2 === 0 && 'border-e',
          i < 2 && 'max-md:border-b',
          i === 1 && 'md:border-e',
        )
        return t.onClick ? (
          <button key={t.label} type="button" onClick={t.onClick} className={cn(cls, 'hover:bg-accent/40')}>
            {body}
          </button>
        ) : (
          <div key={t.label} className={cls}>
            {body}
          </div>
        )
      })}
    </div>
  )
}

/** What needs the owner: a card each, saying what happened and why, with the fix right there. */
function Needs({ needs, onStory }: { needs: AiDayNeed[]; onStory: (id: string) => void }) {
  const queryClient = useQueryClient()
  const fine = useMutation({
    mutationFn: markAiDayReviewed,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['ai-day'] }),
    onError: (err) => toast.error(err.message),
  })
  // A flagged chat's "looks fine" tells the chat review it wasn't a problem, as in the inbox.
  const verdict = useMutation({
    mutationFn: (reviewId: string) => setReviewVerdict(reviewId, 'wrong'),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['ai-day'] }),
    onError: (err) => toast.error(err.message),
  })
  const looksFine = (id: string) => (
    <Button size="sm" variant="ghost" className="ms-auto text-muted-foreground" onClick={() => fine.mutate(id)}>
      Looks fine
    </Button>
  )
  return (
    <section className="flex flex-col gap-2.5">
      <div className="flex items-baseline gap-2">
        <h2 className="text-[13px] font-semibold text-foreground">Needs a look</h2>
        {needs.length > 0 && (
          <span className="rounded-full bg-primary/10 px-1.5 text-xs text-primary tabular-nums">{needs.length}</span>
        )}
      </div>
      {needs.length === 0 && <p className="text-muted-foreground">Nothing right now.</p>}
      {needs.map((n) => (
        <article key={n.id} className="flex flex-col gap-2.5 rounded-xl border px-4 py-3.5">
          {n.kind === 'waiting' && (
            <>
              <NeedHead
                tone="amber"
                chip="Waiting on you"
                name={n.name}
                where={where(n.channel, n.at)}
                right={`Waiting ${waited(n.waitingMinutes)}`}
              />
              <p className="leading-relaxed text-pretty text-foreground/85">{n.reason}</p>
              <div className="flex flex-wrap gap-2">
                <Button asChild size="sm">
                  <Link to="/inbox/$conversationId" params={{ conversationId: n.conversationId }}>
                    Reply now
                  </Link>
                </Button>
                <Button size="sm" variant="outline" onClick={() => onStory(n.conversationId)}>
                  What happened
                </Button>
                {looksFine(n.id)}
              </div>
            </>
          )}
          {n.kind === 'stopped' && (
            <>
              <NeedHead
                tone="red"
                chip="Blocked reply"
                name={n.name}
                where={where(n.channel, n.at)}
                right={n.sent ? 'Handled after a retry' : undefined}
              />
              <p className="leading-relaxed text-pretty text-foreground/85">
                The AI wrote <span className="rounded bg-destructive/8 px-1 text-destructive">“{n.original}”</span>, but{' '}
                {n.summary.charAt(0).toLowerCase()}
                {n.summary.slice(1)}.{n.sent ? <> It sent “{n.sent}” instead.</> : ' It rewrote it.'}
              </p>
              <div className="flex flex-wrap gap-2">
                {n.conversationId && (
                  <Button size="sm" variant="outline" onClick={() => onStory(n.conversationId as string)}>
                    Open chat
                  </Button>
                )}
                <Button asChild size="sm" variant="outline">
                  <Link to="/train" search={{ tab: 'personality' }}>
                    Add a rule
                  </Link>
                </Button>
                {looksFine(n.id)}
              </div>
            </>
          )}
          {n.kind === 'flagged' && (
            <>
              <NeedHead tone="amber" chip="May have gone wrong" name={n.name} where={where(n.channel, n.at)} />
              <p className="leading-relaxed text-pretty text-foreground/85">{n.summary}</p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => onStory(n.conversationId)}>
                  What happened
                </Button>
                <Button asChild size="sm" variant="outline">
                  <Link to="/inbox/$conversationId" params={{ conversationId: n.conversationId }}>
                    Open chat
                  </Link>
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="ms-auto text-muted-foreground"
                  onClick={() => verdict.mutate(n.id)}
                >
                  Looks fine
                </Button>
              </div>
            </>
          )}
          {n.kind === 'gap' && (
            <>
              <NeedHead tone="blue" chip="Couldn’t answer" name={`${n.count} chats`} />
              <p className="leading-relaxed text-pretty text-foreground/85">
                People asked <b className="font-medium text-foreground">“{n.title}”</b> The AI didn’t know, so it handed
                each one to you.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button asChild size="sm">
                  <Link to="/train" search={{ tab: 'suggestions' }}>
                    Teach the answer
                  </Link>
                </Button>
              </div>
            </>
          )}
        </article>
      ))}
    </section>
  )
}

const waited = (minutes: number) =>
  minutes < 60 ? `${minutes} min` : minutes < 1440 ? `${Math.round(minutes / 60)} h` : `${Math.round(minutes / 1440)} d`
const where = (channel: Channel | null, at: string) =>
  [channel ? channelMeta[channel].label : null, format(new Date(at), 'HH:mm')].filter(Boolean).join(' · ')

const TONES = {
  amber: 'bg-warning/12 text-warning-foreground',
  red: 'bg-destructive/8 text-destructive',
  blue: 'bg-[#edf2fc] text-[#3d5a9a] dark:bg-[#1f2a40] dark:text-[#9db6ec]',
} as const

function NeedHead({
  tone,
  chip,
  name,
  where,
  right,
}: {
  tone: keyof typeof TONES
  chip: string
  name: string
  where?: string
  right?: string
}) {
  return (
    <div className="flex items-center gap-2.5">
      <span className={cn('shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-medium', TONES[tone])}>{chip}</span>
      <span className="truncate font-medium text-foreground">{name}</span>
      {where && <span className="shrink-0 text-xs text-muted-foreground">{where}</span>}
      {right && <span className="ms-auto shrink-0 text-xs text-muted-foreground">{right}</span>}
    </div>
  )
}

const ITEM: Record<AiDayItem['kind'], { icon: LucideIcon; tone: string }> = {
  routine: { icon: Bot, tone: 'bg-primary/10 text-primary' },
  replied: { icon: MessageSquare, tone: 'bg-muted text-muted-foreground' },
  drafted: { icon: MessageSquare, tone: 'bg-muted text-muted-foreground' },
  nudged: { icon: Send, tone: 'bg-muted text-muted-foreground' },
  quiet: { icon: CircleMinus, tone: 'bg-muted text-muted-foreground' },
  handed_over: { icon: UserRoundCheck, tone: 'bg-warning/12 text-warning-foreground' },
  reply_stopped: { icon: ShieldAlert, tone: 'bg-destructive/8 text-destructive' },
  order_placed: { icon: ShoppingBag, tone: 'bg-success/12 text-success-foreground' },
  payment_link: { icon: ShoppingBag, tone: 'bg-success/12 text-success-foreground' },
  follow_up: { icon: Send, tone: 'bg-muted text-muted-foreground' },
  draft_approved: { icon: MessageSquare, tone: 'bg-muted text-muted-foreground' },
  draft_edited: { icon: MessageSquare, tone: 'bg-muted text-muted-foreground' },
  draft_rejected: { icon: CircleHelp, tone: 'bg-muted text-muted-foreground' },
}

function Timeline({
  items,
  filter,
  loading,
  days,
  onStory,
}: {
  items: AiDayItem[]
  filter: Filter
  loading: boolean
  days: number
  onStory: (id: string) => void
}) {
  const shown = items.filter((i) =>
    filter === 'sales'
      ? i.kind === 'order_placed' || i.kind === 'payment_link'
      : filter === 'handovers'
        ? i.kind === 'handed_over'
        : true,
  )
  if (loading) return <Skeleton className="h-60 rounded-xl" />
  if (shown.length === 0) {
    return <p className="text-muted-foreground">{filter === 'all' ? 'Nothing yet.' : 'None on this day.'}</p>
  }
  return (
    <ol className="flex flex-col">
      {shown.map((i) => {
        const { icon: Icon, tone } = ITEM[i.kind]
        const content = (
          <>
            <span className="pt-0.5 text-[11px] text-muted-foreground tabular-nums">
              {format(new Date(i.at), days === 1 ? 'HH:mm' : 'd MMM')}
            </span>
            <span className={cn('flex size-[22px] items-center justify-center rounded-full [&_svg]:size-3', tone)}>
              <Icon />
            </span>
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="text-foreground">{i.title}</span>
              {i.detail && <span className="line-clamp-2 text-xs text-muted-foreground">{i.detail}</span>}
            </span>
          </>
        )
        const cls = 'grid grid-cols-[40px_22px_minmax(0,1fr)] gap-2 rounded-lg px-2 py-2 -mx-2 text-start'
        return (
          <li key={i.id}>
            {i.routineId ? (
              <Link
                to="/autopilot/$routineId"
                params={{ routineId: i.routineId }}
                className={cn(cls, 'w-full hover:bg-accent/50')}
              >
                {content}
              </Link>
            ) : i.conversationId ? (
              <button
                type="button"
                title={formatDistanceToNowStrict(new Date(i.at), { addSuffix: true })}
                onClick={() => onStory(i.conversationId as string)}
                className={cn(cls, 'w-full hover:bg-accent/50')}
              >
                {content}
              </button>
            ) : (
              <div className={cls}>{content}</div>
            )}
          </li>
        )
      })}
    </ol>
  )
}
