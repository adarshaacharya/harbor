import type { SecurityEvent } from '@harbor/shared'
import { useQuery } from '@tanstack/react-query'
import { format, formatDistanceToNowStrict, isToday, isYesterday } from 'date-fns'
import { Eye } from 'lucide-react'
import { Skeleton } from '@/components/ui/skeleton'
import { securityEventsQuery } from '@/lib/api'
import { ContentSection, SettingsBox } from '../components/content-section'

/** What each action reads as in a sentence: "Aadarsha viewed the WooCommerce consumer key". */
const VERB: Record<string, string> = { 'secret.viewed': 'viewed' }

/** The same person doing the same thing within this long reads as one line ("3 times"). */
const SAME_MS = 15 * 60_000

type Line = SecurityEvent & { times: number }

function fold(events: SecurityEvent[]) {
  const lines: Line[] = []
  for (const e of events) {
    const last = lines.at(-1)
    if (
      last &&
      last.who === e.who &&
      last.action === e.action &&
      last.target === e.target &&
      new Date(last.at).getTime() - new Date(e.at).getTime() < SAME_MS
    ) {
      last.times++
      continue
    }
    lines.push({ ...e, times: 1 })
  }
  return lines
}

const dayOf = (at: string) => {
  const d = new Date(at)
  return isToday(d) ? 'Today' : isYesterday(d) ? 'Yesterday' : format(d, 'd MMM yyyy')
}

/** Settings → Audit log: sensitive actions in the shop, newest first. Owners and admins. */
export function SettingsAuditLog() {
  const { data, isPending } = useQuery(securityEventsQuery)
  const lines = fold(data ?? [])
  const days = new Map<string, Line[]>()
  for (const l of lines) days.set(dayOf(l.at), [...(days.get(dayOf(l.at)) ?? []), l])

  return (
    <ContentSection title="Audit log" desc="Who looked at saved keys, and when.">
      {isPending ? (
        <Skeleton className="h-40 rounded-xl" />
      ) : lines.length === 0 ? (
        <p className="text-muted-foreground">Nothing yet.</p>
      ) : (
        <div className="flex flex-col gap-5">
          {[...days].map(([day, list]) => (
            <section key={day} className="flex flex-col gap-2">
              <h3 className="text-[11px] font-semibold tracking-[0.04em] text-muted-foreground uppercase">{day}</h3>
              <SettingsBox className="divide-y">
                {list.map((l) => (
                  <div key={l.id} className="flex items-center gap-3 px-4 py-2.5">
                    <Eye className="size-4 shrink-0 text-muted-foreground" />
                    <p className="min-w-0 flex-1 truncate text-foreground">
                      <span className="font-medium">{l.who}</span> {VERB[l.action] ?? l.action}{' '}
                      <span className="font-medium">{l.target}</span>
                      {l.times > 1 && <span className="text-muted-foreground"> · {l.times} times</span>}
                    </p>
                    {l.ipAddress && (
                      <span className="hidden shrink-0 font-mono text-[11px] text-muted-foreground sm:block">
                        {l.ipAddress}
                      </span>
                    )}
                    <time
                      dateTime={l.at}
                      title={new Date(l.at).toLocaleString()}
                      className="w-20 shrink-0 text-end text-xs text-muted-foreground tabular-nums"
                    >
                      {isToday(new Date(l.at))
                        ? formatDistanceToNowStrict(new Date(l.at), { addSuffix: true })
                        : format(new Date(l.at), 'HH:mm')}
                    </time>
                  </div>
                ))}
              </SettingsBox>
            </section>
          ))}
        </div>
      )}
    </ContentSection>
  )
}
