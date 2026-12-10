import type { AiDay, AiDayChat, AiDayEvent, AiDayGroup, HandoverKind } from '@harbor/shared'
import { formatMoney } from '@harbor/shared'
import { Link } from '@tanstack/react-router'
import { format } from 'date-fns'
import { Bot, CircleAlert, Megaphone, Package, Wallet } from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'
import { ScrollRow } from '@/components/data/scroll-row'
import { ContactAvatar } from '@/features/inbox/channel'
import { cn } from '@/lib/utils'

/** Wide enough for the side panel to sit beside the page instead of over it. */
export function useWide() {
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
export type Opened = { kind: 'chat'; id: string } | { kind: 'run'; id: string }

/** Right now: in chats, waiting for messages, paused at the AI limit, or off. */
export function Live({ live }: { live: AiDay['live'] }) {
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

export const PERIOD: Record<number, { lead: string; empty: string }> = {
  1: { lead: 'Today', empty: 'No new chats yet today.' },
  0: { lead: 'Yesterday', empty: 'No chats yesterday.' },
  7: { lead: 'This week', empty: 'No chats in the last 7 days.' },
  30: { lead: 'In the last 30 days', empty: 'No chats in the last 30 days.' },
}

/** The period in one sentence: what the AI did, and how many things wait on you. */
export function Sentence({ day, needs }: { day: AiDay; needs: number }) {
  const period = PERIOD[day.days] ?? { lead: '', empty: '' }
  const posted = day.events.filter((e) => e.group === 'posts' && e.title.startsWith('Posted')).length
  const parts: ReactNode[] = []
  if (day.chats > 0)
    parts.push(
      <>
        answered <b className="font-semibold">{day.handledAlone}</b> of {day.chats} chats on its own
      </>,
    )
  if (day.sales.byAi.orders > 0)
    parts.push(
      <>
        took <b className="font-semibold">{day.sales.byAi.orders}</b> {day.sales.byAi.orders === 1 ? 'order' : 'orders'}{' '}
        worth <b className="font-semibold">{formatMoney(day.sales.byAi.total, day.sales.currency)}</b>
      </>,
    )
  if (posted > 0) parts.push(<>posted {posted === 1 ? 'once' : `${posted} times`}</>)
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

export function Tiles({ day }: { day: AiDay }) {
  // AI providers bill in US dollars, so AI cost stays in them; US$ keeps it apart from the shop's own money.
  const usd = (n: number) => `US$${n < 1 && n > 0 ? n.toFixed(2) : Math.round(n).toLocaleString('en-US')}`
  const tiles = [
    {
      label: 'Sold',
      value: formatMoney(day.sales.total, day.sales.currency),
      note: `${day.sales.orders} ${day.sales.orders === 1 ? 'order' : 'orders'}${
        day.sales.byAi.orders ? ` · ${day.sales.byAi.orders} by AI` : ''
      }`,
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
export function Timeline({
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
