import type { AiDay } from '@harbor/shared'
import { formatMoney } from '@harbor/shared'
import { Link, type LinkProps, useNavigate } from '@tanstack/react-router'
import { ArrowUp, MessageCircle } from 'lucide-react'
import { useState } from 'react'
import { openAssistant } from '@/features/assistant/open'
import { useCurrentUser } from '@/hooks/use-current-user'

/** "Good morning, Asha": the time of day and the first name, nothing more. */
export function Greeting() {
  const me = useCurrentUser()
  const hour = new Date().getHours()
  const part = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'
  const first = me?.name?.trim().split(/\s+/)[0]
  return (
    <p className="text-[17px] font-semibold tracking-[-0.01em] text-foreground">{first ? `${part}, ${first}` : part}</p>
  )
}

/** One line to ask the Assistant about the shop: it opens the Assistant with the question ready to send. */
export function AskBox() {
  const navigate = useNavigate()
  const [text, setText] = useState('')
  const ask = () => {
    const q = text.trim()
    if (!q) return
    // The same panel as the top bar's Ask; phones have no panel, so they get the Assistant page.
    if (window.matchMedia('(min-width: 768px)').matches) openAssistant(q)
    else void navigate({ to: '/assistant', search: { draft: q.slice(0, 500) } })
    setText('')
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        ask()
      }}
      className="flex h-9 items-center gap-2 rounded-lg border bg-background ps-3 pe-1 focus-within:border-foreground/30"
    >
      <MessageCircle className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        aria-label="Ask about your shop"
        placeholder="Ask about your shop…"
        className="h-full min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground"
      />
      <button
        type="submit"
        aria-label="Ask"
        disabled={!text.trim()}
        className="flex size-7 items-center justify-center rounded-md bg-foreground text-background transition-opacity disabled:opacity-0"
      >
        <ArrowUp className="size-3.5" />
      </button>
    </form>
  )
}

/** A line of the days, scaled to its own highest day; flat when nothing happened. */
function Sparkline({ values }: { values: number[] }) {
  if (values.length < 2) return null
  const w = 64
  const h = 22
  const max = Math.max(...values)
  const pts = values.map((v, i) => [(i / (values.length - 1)) * w, max > 0 ? h - 2 - (v / max) * (h - 4) : h - 2])
  const line = pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden className="shrink-0 overflow-visible">
      <polygon points={`0,${h} ${line} ${w},${h}`} className="fill-primary/8" />
      <polyline
        points={line}
        fill="none"
        strokeWidth={1.5}
        strokeLinejoin="round"
        strokeLinecap="round"
        className="stroke-primary/70"
      />
    </svg>
  )
}

/** Whole units: the tile is a glance, the page it opens has the cents. */
const whole = (n: number, currency: string) => formatMoney(Math.round(n), currency)

/** Three numbers for the period, each with its days drawn small, each opening the page that has the detail. */
export function Numbers({ day }: { day: AiDay }) {
  const tiles: { label: string; value: string; trend: number[]; link: LinkProps }[] = [
    {
      label: 'Sold',
      value: whole(day.sales.total, day.sales.currency),
      trend: day.trend.map((t) => t.sold),
      link: { to: '/orders', search: { status: 'all' } },
    },
    {
      label: 'AI solved',
      value: `${day.handledAlone}/${day.chats}`,
      trend: day.trend.map((t) => t.solved),
      link: { to: '/review', search: { tab: 'results' } },
    },
    {
      label: 'Paid in',
      value: whole(day.paidIn.total, day.paidIn.currency),
      trend: day.trend.map((t) => t.paid),
      link: { to: '/money' },
    },
  ]
  return (
    <div className="grid grid-cols-3 gap-2">
      {tiles.map((t) => (
        <Link
          key={t.label}
          {...t.link}
          className="flex items-end justify-between gap-2 rounded-lg border px-2.5 py-2 transition-colors hover:bg-accent/40 sm:px-3 sm:py-2.5"
        >
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="text-xs text-muted-foreground">{t.label}</span>
            <span className="truncate text-[14px] font-semibold text-foreground tabular-nums sm:text-[17px]">
              {t.value}
            </span>
          </div>
          <span className="hidden sm:block">
            <Sparkline values={t.trend} />
          </span>
        </Link>
      ))}
    </div>
  )
}
