import type { AiDay, AiDayChat, AiDayItem, AiDayNeed, HandoverKind } from '@omni/shared'
import { AI_DAY_RANGES, formatMoney } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getRouteApi, Link, useNavigate } from '@tanstack/react-router'
import { format } from 'date-fns'
import { Bot, Check } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { ContactAvatar } from '@/features/inbox/channel'
import { aiDayQuery, markAiDayReviewed, setReviewVerdict } from '@/lib/api'
import { cn } from '@/lib/utils'
import { StoryBody, StorySheet } from './story'

const route = getRouteApi('/_authenticated/ai-day/')
const tz = Intl.DateTimeFormat().resolvedOptions().timeZone

/** Wide enough for the story to sit beside the list instead of over it. */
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

type Tab = { key: 'all' | 'sold' | 'handed' | 'quiet' | 'autopilot'; handover?: HandoverKind }

/**
 * What the AI did: one sentence, what needs the owner (with the fix on each card), and every chat by how it
 * ended, plus Autopilot's routines. The selected chat's story sits on the right (a sheet on phones).
 */
export function AiDayPage() {
  const { days: picked } = route.useSearch()
  const navigate = useNavigate()
  const wide = useWide()
  const days = picked ?? 1
  const { data, isPending } = useQuery(aiDayQuery(days, tz))
  const [tab, setTab] = useState<Tab>({ key: 'all' })
  const [picked2, setPicked] = useState<string | null>(null)
  const [closed, setClosed] = useState(false)
  // On wide screens the first chat's story shows until the owner picks another or closes it.
  const story = picked2 ?? (wide && !closed ? (data?.chatList[0]?.conversationId ?? null) : null)
  const open = (id: string) => {
    setPicked(id)
    setClosed(false)
  }
  const close = () => {
    setPicked(null)
    setClosed(true)
  }

  return (
    <div className="flex min-h-0 flex-1 text-[13px]">
      <div className="flex min-w-0 flex-1 flex-col overflow-y-auto">
        <header className="flex h-14 shrink-0 items-center gap-3 border-b px-4 md:px-6">
          <h1 className="flex-1 text-[17px] font-semibold tracking-[-0.01em] text-foreground">AI’s day</h1>
          <fieldset aria-label="Period" className="flex rounded-lg bg-muted p-0.5 text-xs">
            {AI_DAY_RANGES.map((d) => (
              <button
                key={d}
                type="button"
                aria-pressed={days === d}
                onClick={() => {
                  setPicked(null)
                  void navigate({ to: '/ai-day', search: d === 1 ? {} : { days: d as 7 | 30 } })
                }}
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

        {isPending || !data ? (
          <div className="flex flex-col gap-4 px-4 py-5 md:px-6">
            <Skeleton className="h-7 w-2/3 rounded-md" />
            <Skeleton className="h-28 rounded-xl" />
            <Skeleton className="h-60 rounded-xl" />
          </div>
        ) : (
          <>
            <div className="flex flex-col gap-5 px-4 pt-5 md:px-6">
              <Sentence day={data} onTab={setTab} />
              <Needs needs={data.needs} onStory={open} />
              <Tabs day={data} tab={tab} onTab={setTab} />
            </div>
            <Rows day={data} tab={tab} days={days} selected={story} onStory={open} />
          </>
        )}
      </div>

      {wide && story && (
        <aside className="flex w-95 shrink-0 border-s">
          <StoryBody key={story} conversationId={story} days={days} tz={tz} onClose={close} />
        </aside>
      )}
      <StorySheet conversationId={wide ? null : picked2} days={days} tz={tz} onClose={() => setPicked(null)} />
    </div>
  )
}

const PERIOD: Record<number, { lead: string; empty: string }> = {
  1: { lead: '', empty: 'No new chats yet today.' },
  7: { lead: 'This week ', empty: 'No chats in the last 7 days.' },
  30: { lead: 'In the last 30 days ', empty: 'No chats in the last 30 days.' },
}

/** The period in one sentence; its numbers switch the list below. */
function Sentence({ day, onTab }: { day: AiDay; onTab: (tab: Tab) => void }) {
  const period = PERIOD[day.days] ?? { lead: '', empty: '' }
  const cost = <span className="text-sm text-muted-foreground">Cost ${day.costUsd.toFixed(2)}.</span>
  if (day.chats === 0) {
    return (
      <p className="text-[17px] leading-relaxed text-foreground">
        {period.empty} {cost}
      </p>
    )
  }
  const link = (text: string, tab: Tab) => (
    <button
      type="button"
      onClick={() => onTab(tab)}
      className="font-semibold text-foreground underline decoration-border decoration-1 underline-offset-4 hover:decoration-foreground/40"
    >
      {text}
    </button>
  )
  const lead = period.lead ? `${period.lead}the AI` : 'The AI'
  return (
    <p className="max-w-170 text-[17px] leading-[1.55] text-pretty text-foreground">
      {lead} answered {link(`${day.handledAlone} of ${day.chats} chats`, { key: 'all' })} on its own
      {day.handedOver > 0 && <>, handed {link(`${day.handedOver} to you`, { key: 'handed' })}</>}
      {day.sales.orders > 0 && <> and sold {link(formatMoney(day.sales.total, day.sales.currency), { key: 'sold' })}</>}
      . {cost}
    </p>
  )
}

const TONES = {
  coral: 'bg-primary/12 text-primary',
  red: 'bg-destructive/8 text-destructive',
  amber: 'bg-warning/12 text-warning-foreground',
  blue: 'bg-[#edf2fc] text-[#3d5a9a] dark:bg-[#1f2a40] dark:text-[#9db6ec]',
} as const

/** What needs the owner, two cards to a row: the reason, a line, and the fix right there. */
function Needs({ needs, onStory }: { needs: AiDayNeed[]; onStory: (id: string) => void }) {
  const queryClient = useQueryClient()
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['ai-day'] })
  const fine = useMutation({
    mutationFn: markAiDayReviewed,
    onSuccess: refresh,
    onError: (e) => toast.error(e.message),
  })
  // A flagged chat's "looks fine" tells the chat review it wasn't a problem, as in the inbox.
  const verdict = useMutation({
    mutationFn: (reviewId: string) => setReviewVerdict(reviewId, 'wrong'),
    onSuccess: refresh,
    onError: (e) => toast.error(e.message),
  })
  if (needs.length === 0) return null
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-[11px] font-semibold tracking-[0.04em] text-primary uppercase">Needs you · {needs.length}</h2>
      <div className="grid gap-2.5 md:grid-cols-2">
        {needs.map((n) => {
          const ok =
            n.kind === 'gap' ? undefined : () => (n.kind === 'flagged' ? verdict.mutate(n.id) : fine.mutate(n.id))
          return (
            <article
              key={n.id}
              className={cn(
                'flex flex-col gap-2 rounded-xl border px-3.5 py-3',
                n.kind === 'waiting' && 'border-primary/25 bg-primary/[0.035]',
              )}
            >
              {n.kind === 'waiting' && (
                <>
                  <Head
                    tone="coral"
                    chip="Waiting"
                    name={n.name}
                    meta={`Waiting ${waited(n.waitingMinutes)}`}
                    metaTone="text-primary"
                    onOk={ok}
                  />
                  <p className="line-clamp-2 text-pretty text-foreground/85">{n.reason}</p>
                  <div className="flex gap-2">
                    <Button asChild size="sm">
                      <Link to="/inbox/$conversationId" params={{ conversationId: n.conversationId }}>
                        Reply now
                      </Link>
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => onStory(n.conversationId)}>
                      What happened
                    </Button>
                  </div>
                </>
              )}
              {n.kind === 'stopped' && (
                <>
                  <Head
                    tone="red"
                    chip="Stopped reply"
                    name={n.name}
                    meta={format(new Date(n.at), 'HH:mm')}
                    onOk={ok}
                  />
                  <p className="line-clamp-2 text-pretty text-foreground/85">
                    It wrote <s className="text-destructive decoration-destructive/40">{n.original}</s>
                    {n.sent ? <> · sent “{n.sent}”</> : ' · rewrote it'}
                  </p>
                  <div className="flex gap-2">
                    <Button asChild size="sm" variant="outline">
                      <Link to="/agents/$agentId" params={{ agentId: 'sales' }} search={{ tab: 'instructions' }}>
                        Add a rule
                      </Link>
                    </Button>
                    {n.conversationId && (
                      <Button size="sm" variant="ghost" onClick={() => onStory(n.conversationId as string)}>
                        What happened
                      </Button>
                    )}
                  </div>
                </>
              )}
              {n.kind === 'flagged' && (
                <>
                  <Head
                    tone="amber"
                    chip="May have gone wrong"
                    name={n.name}
                    meta={format(new Date(n.at), 'HH:mm')}
                    onOk={ok}
                  />
                  <p className="line-clamp-2 text-pretty text-foreground/85">{n.summary}</p>
                  <div className="flex gap-2">
                    <Button size="sm" variant="outline" onClick={() => onStory(n.conversationId)}>
                      What happened
                    </Button>
                  </div>
                </>
              )}
              {n.kind === 'gap' && (
                <>
                  <Head tone="blue" chip="Didn’t know" name={`Asked ${n.count} times`} />
                  <p className="line-clamp-2 text-pretty text-foreground/85">“{n.title}”</p>
                  <div className="flex gap-2">
                    <Button asChild size="sm">
                      <Link to="/agents/$agentId" params={{ agentId: 'sales' }} search={{ tab: 'learned' }}>
                        Teach the answer
                      </Link>
                    </Button>
                  </div>
                </>
              )}
            </article>
          )
        })}
      </div>
    </section>
  )
}

function Head({
  tone,
  chip,
  name,
  meta,
  metaTone,
  onOk,
}: {
  tone: keyof typeof TONES
  chip: string
  name: string
  meta?: string
  metaTone?: string
  onOk?: () => void
}) {
  return (
    <div className="flex items-center gap-2">
      <span className={cn('shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-medium', TONES[tone])}>{chip}</span>
      <span className="truncate font-semibold text-foreground">{name}</span>
      {meta && <span className={cn('ms-auto shrink-0 text-xs text-muted-foreground', metaTone)}>{meta}</span>}
      {onOk && (
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label="Looks fine"
          title="Looks fine"
          className={cn('-me-1 text-muted-foreground', !meta && 'ms-auto')}
          onClick={onOk}
        >
          <Check />
        </Button>
      )}
    </div>
  )
}

const waited = (minutes: number) =>
  minutes < 60 ? `${minutes} min` : minutes < 1440 ? `${Math.round(minutes / 60)} h` : `${Math.round(minutes / 1440)} d`

const TABS: { key: Tab['key']; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'sold', label: 'Sold' },
  { key: 'handed', label: 'Handed to you' },
  { key: 'quiet', label: 'Quiet' },
  { key: 'autopilot', label: 'Autopilot' },
]

const routinesOf = (day: AiDay) => day.timeline.filter((i) => i.kind === 'routine')

function Tabs({ day, tab, onTab }: { day: AiDay; tab: Tab; onTab: (tab: Tab) => void }) {
  const count = (key: Tab['key']) =>
    key === 'all'
      ? day.chatList.length
      : key === 'autopilot'
        ? routinesOf(day).length
        : day.chatList.filter((c) => c.outcome === key).length
  return (
    <div className="flex flex-col gap-3">
      <div role="tablist" aria-label="Show" className="flex gap-5 overflow-x-auto border-b">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab.key === t.key}
            onClick={() => onTab({ key: t.key })}
            className={cn(
              'shrink-0 py-2 text-muted-foreground hover:text-foreground',
              tab.key === t.key && 'font-semibold text-foreground shadow-[inset_0_-2px_0_var(--primary)]',
            )}
          >
            {t.label} {count(t.key)}
          </button>
        ))}
      </div>
      {tab.key === 'handed' && day.reasons.length > 0 && (
        <div className="-mt-1 flex flex-wrap items-center gap-1.5">
          <span className="me-0.5 text-xs text-muted-foreground">Why:</span>
          {day.reasons.map((r) => (
            <button
              key={r.kind}
              type="button"
              aria-pressed={tab.handover === r.kind}
              onClick={() => onTab({ key: 'handed', handover: tab.handover === r.kind ? undefined : r.kind })}
              className={cn(
                'rounded-full bg-muted px-2.5 py-0.5 text-xs text-foreground hover:bg-accent',
                tab.handover === r.kind && 'bg-foreground text-background hover:bg-foreground/90',
              )}
            >
              {r.label} · {r.count}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

const ROW =
  'grid w-full grid-cols-[32px_minmax(0,1fr)_auto] items-center gap-3 border-t border-border/60 px-4 py-2.5 text-start md:grid-cols-[32px_minmax(0,1fr)_190px_56px] md:px-6'

function Rows({
  day,
  tab,
  days,
  selected,
  onStory,
}: {
  day: AiDay
  tab: Tab
  days: number
  selected: string | null
  onStory: (id: string) => void
}) {
  const when = (at: string) => format(new Date(at), days === 1 ? 'HH:mm' : 'd MMM')
  if (tab.key === 'autopilot') {
    const runs = routinesOf(day)
    if (runs.length === 0) return <Empty>No routines ran.</Empty>
    return (
      <ul className="pt-1 pb-8">
        {runs.map((r) => (
          <li key={r.id}>
            <RoutineRow run={r} when={when(r.at)} />
          </li>
        ))}
      </ul>
    )
  }
  const shown = day.chatList.filter(
    (c) => (tab.key === 'all' || c.outcome === tab.key) && (!tab.handover || c.handover === tab.handover),
  )
  if (shown.length === 0) return <Empty>None.</Empty>
  return (
    <ul className="pt-1 pb-8">
      {shown.map((c) => (
        <li key={c.conversationId}>
          <ChatRow
            chat={c}
            when={when(c.at)}
            active={selected === c.conversationId}
            onOpen={() => onStory(c.conversationId)}
          />
        </li>
      ))}
    </ul>
  )
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="px-4 py-4 text-muted-foreground md:px-6">{children}</p>
}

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
        <span className="truncate font-semibold text-foreground">{chat.name}</span>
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

function RoutineRow({ run, when }: { run: AiDayItem; when: string }) {
  return (
    <Link
      to="/autopilot/$routineId"
      params={{ routineId: run.routineId ?? '' }}
      className={cn(ROW, 'hover:bg-accent/40')}
    >
      <span className="flex size-8 items-center justify-center rounded-full bg-primary/10 text-primary">
        <Bot className="size-4" />
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="truncate font-semibold text-foreground">{run.title}</span>
        <span className="truncate text-xs text-muted-foreground">{run.detail}</span>
      </span>
      <span className="hidden text-xs text-muted-foreground md:block">
        {run.detail === 'Didn’t finish' ? 'Didn’t finish' : run.detail === 'Nothing to report' ? 'Quiet' : 'Done'}
      </span>
      <span className="text-end text-xs text-muted-foreground tabular-nums">{when}</span>
    </Link>
  )
}
