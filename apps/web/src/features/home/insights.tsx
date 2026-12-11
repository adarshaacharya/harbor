import type { CustomerThemes, TodayData, UnmetDemand } from '@harbor/shared'
import { Link } from '@tanstack/react-router'
import { format } from 'date-fns'
import { type ReactNode, useState } from 'react'

const heading = 'text-[11px] font-semibold tracking-[0.04em] text-muted-foreground uppercase'

/**
 * What customers wanted in one card: ready-to-buy chats against the ones that got a checkout link (why the rest
 * didn't, on a click), what they asked for that isn't stocked, and the top two things they talked about. Hidden
 * until there's something to show.
 */
export function Customers({ demand, themes }: { demand: UnmetDemand; themes: CustomerThemes | null }) {
  const [why, setWhy] = useState(false)
  const topics = themes?.items.slice(0, 2) ?? []
  if (demand.asked === 0 && demand.notFound.length === 0 && topics.length === 0) return null
  const missed = demand.asked - demand.linked
  const share = demand.asked ? Math.round((demand.linked / demand.asked) * 100) : 0
  return (
    <section aria-labelledby="customers" className="flex flex-col gap-2">
      <h2 id="customers" className={heading}>
        Customers · {demand.days} days
      </h2>
      <div className="flex flex-col divide-y rounded-lg border bg-card">
        {demand.asked > 0 && (
          <div className="flex flex-col gap-2 px-3 py-2.5">
            <p className="flex items-baseline gap-1.5 text-muted-foreground">
              <b className="text-[17px] font-semibold text-foreground tabular-nums">{demand.asked}</b> asked to buy
              <span className="px-1">·</span>
              <b className="text-[17px] font-semibold text-foreground tabular-nums">{demand.linked}</b> got a link
            </p>
            <div
              role="img"
              aria-label={`${demand.linked} of ${demand.asked} got a link`}
              className="flex h-1.5 overflow-hidden rounded-full bg-muted"
            >
              <span className="bg-success" style={{ width: `${share}%` }} />
              <span className="bg-primary/40" style={{ width: `${100 - share}%` }} />
            </div>
            {missed > 0 && demand.reasons.length > 0 && (
              <button
                type="button"
                aria-expanded={why}
                onClick={() => setWhy((w) => !w)}
                className="self-start text-xs text-muted-foreground hover:text-foreground"
              >
                Why {missed} didn’t
              </button>
            )}
            {why && (
              <ul aria-label="Why not" className="flex flex-col">
                {demand.reasons.map((r) => (
                  <li key={r.reason} className="flex gap-2 py-1 text-xs">
                    <span className="min-w-0 flex-1 text-foreground">{r.reason}</span>
                    <span className="text-muted-foreground tabular-nums">{r.chats}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        {demand.notFound.length > 0 && (
          <List label="Not stocked" rows={demand.notFound.slice(0, 3).map((q) => [q.query, `${q.times}×`])} />
        )}
        {topics.length > 0 && (
          <List label="Talked about" rows={topics.map((t) => [t.title, `${t.chats}`])}>
            <Link
              to="/review"
              search={{ tab: 'results' }}
              className="text-xs text-muted-foreground hover:text-foreground"
            >
              See all
            </Link>
          </List>
        )}
      </div>
    </section>
  )
}

function List({ label, rows, children }: { label: string; rows: [string, string][]; children?: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 px-3 py-2.5">
      <div className="flex items-center justify-between">
        <span className="text-xs text-muted-foreground">{label}</span>
        {children}
      </div>
      <ul aria-label={label} className="flex flex-col">
        {rows.map(([name, n]) => (
          <li key={name} className="flex gap-2 py-0.5">
            <span className="min-w-0 flex-1 truncate text-foreground">{name}</span>
            <span className="text-muted-foreground tabular-nums">{n}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Today's bookings still to come, by time; nothing for a shop without bookings. */
export function BookingsToday({ items }: { items: TodayData['bookings'] }) {
  if (items.length === 0) return null
  return (
    <section aria-labelledby="bookings-today" className="flex flex-col gap-2">
      <h2 id="bookings-today" className={heading}>
        Bookings today
      </h2>
      <ul className="divide-y rounded-lg border bg-card">
        {items.map((b) => (
          <li key={b.id} className="flex gap-3 px-3.5 py-2">
            <span className="w-11 shrink-0 text-muted-foreground tabular-nums">
              {format(new Date(b.startsAt), 'HH:mm')}
            </span>
            <span className="min-w-0 flex-1 truncate text-foreground">{b.customer}</span>
            <span className="shrink-0 truncate text-muted-foreground">{b.service}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}
