import type { CustomerThemes, TodayData, UnmetDemand } from '@harbor/shared'
import { format } from 'date-fns'

const heading = 'text-[11px] font-semibold tracking-[0.04em] text-muted-foreground uppercase'

/** Ready-to-buy chats against the ones that got a checkout link, and why the rest didn't. Hidden until one asks. */
export function Demand({ demand }: { demand: UnmetDemand }) {
  if (demand.asked === 0 && demand.notFound.length === 0) return null
  const missed = demand.asked - demand.linked
  const share = demand.asked ? Math.round((demand.linked / demand.asked) * 100) : 0
  return (
    <section aria-labelledby="unmet-demand" className="flex flex-col gap-2">
      <h2 id="unmet-demand" className={heading}>
        Unmet demand · {demand.days} days
      </h2>
      <div className="flex flex-col gap-2.5 rounded-lg border bg-card p-3.5">
        {demand.asked > 0 && (
          <>
            <p className="flex flex-wrap items-baseline gap-x-2 text-muted-foreground">
              <b className="text-[22px] font-semibold text-foreground tabular-nums">{demand.asked}</b> asked to buy
              <b className="ml-2 text-[22px] font-semibold text-foreground tabular-nums">{demand.linked}</b> got a
              checkout link
            </p>
            <div
              role="img"
              aria-label={`${demand.linked} of ${demand.asked} got a link`}
              className="flex h-2 overflow-hidden rounded-full bg-muted"
            >
              <span className="bg-success" style={{ width: `${share}%` }} />
              <span className="bg-primary/40" style={{ width: `${100 - share}%` }} />
            </div>
          </>
        )}
        {demand.notFound.length > 0 && (
          <>
            <p className="text-xs text-muted-foreground">Asked for, not in your catalogue:</p>
            <ul aria-label="Not in your catalogue" className="flex flex-col">
              {demand.notFound.map((q) => (
                <li key={q.query} className="flex gap-2 border-t py-1.5 first:border-t-0">
                  <span className="min-w-0 flex-1 truncate text-foreground">{q.query}</span>
                  <span className="text-muted-foreground tabular-nums">{q.times}×</span>
                </li>
              ))}
            </ul>
          </>
        )}
        {missed > 0 && (
          <>
            <p className="text-xs text-muted-foreground">{missed} didn’t, because:</p>
            <ul className="flex flex-col">
              {demand.reasons.map((r) => (
                <li key={r.reason} className="flex gap-2 border-t py-1.5 first:border-t-0">
                  <span className="min-w-0 flex-1 text-foreground">{r.reason}</span>
                  <span className="text-muted-foreground tabular-nums">{r.chats}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </section>
  )
}

/** What customers talked about, as the AI grouped last night's chats, with masked quotes. */
export function Themes({ themes }: { themes: CustomerThemes | null }) {
  if (!themes?.items.length) return null
  return (
    <section aria-labelledby="customer-themes" className="flex flex-col gap-2">
      <h2 id="customer-themes" className={heading}>
        What customers talked about
      </h2>
      <div className="divide-y rounded-lg border bg-card">
        <p className="px-3.5 py-2 text-[11.5px] text-muted-foreground">
          Grouped {format(new Date(`${themes.day}T00:00:00`), 'EEEE')}
        </p>
        {themes.items.map((t) => (
          <div key={t.title} className="flex flex-col gap-1.5 px-3.5 py-2.5">
            <div className="flex items-baseline gap-2">
              <span className="flex-1 font-medium text-foreground">{t.title}</span>
              <span className="text-xs text-muted-foreground">{t.chats} chats</span>
            </div>
            {t.quotes.length > 0 && (
              <ul className="flex flex-col gap-1">
                {t.quotes.map((q) => (
                  <li key={q.text} className="border-l-2 pl-2.5 text-[12.5px] leading-snug text-muted-foreground">
                    “{q.text}” · {q.who}
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
      </div>
    </section>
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
