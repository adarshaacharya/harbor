import { type AiUsageModel, type AiUsageReport, type AiUsageTop, formatUsd, USAGE_CHANNEL_LABELS } from '@harbor/shared'
import { Link } from '@tanstack/react-router'
import { format, parseISO } from 'date-fns'
import { ChevronRight } from 'lucide-react'
import { channelMeta } from '@/features/inbox/channel'
import type { Series } from '@/features/reports/charts'
import { cn } from '@/lib/utils'
import { NOT_A_CHANNEL, NOT_AN_AGENT } from './chart'
import { OTHER_COLOR } from './colors'

const compact = (n: number) => new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n)
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`
const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0)
/** "12 min", "1.5 h", "40 s". */
const minutes = (seconds: number) =>
  seconds < 60
    ? `${Math.round(seconds)} s`
    : seconds < 5400
      ? `${Math.round(seconds / 60)} min`
      : `${compact(seconds / 3600)} h`
/** Speech-to-text billed by audio length, not tokens: its price comes from the list, not per million tokens. */
const byDuration = (m: AiUsageModel) => m.audioSeconds > 0 && m.inputTokens + m.outputTokens === 0

type Line = { key: string; name: string; count: string; cost: number }

/** One line each, in the chart's colours: name, how much and its share; the count shows on hover. */
function ShareList({ label, lines, total, series }: { label: string; lines: Line[]; total: number; series: Series[] }) {
  const colors = new Map(series.map((s) => [s.key, s.className]))
  return (
    <ul aria-label={label} className="flex flex-col">
      {lines.map((l) => {
        const share = pct(l.cost, total)
        const color = colors.get(l.key) ?? OTHER_COLOR
        return (
          <li key={l.key} title={l.count} className="flex items-center gap-3 py-2.5">
            <span className={cn('size-2.5 shrink-0 rounded-[3px]', color)} />
            <span className="min-w-0 flex-1 truncate text-foreground">{l.name}</span>
            <span className="font-medium text-foreground tabular-nums">{formatUsd(l.cost)}</span>
            <span className="w-10 text-end text-muted-foreground tabular-nums">{share}%</span>
          </li>
        )
      })}
    </ul>
  )
}

export function AgentList({ data, series }: { data: AiUsageReport; series: Series[] }) {
  return (
    <ShareList
      label="Spend by agent"
      total={data.total.cost}
      series={series}
      lines={data.agents.map((a) => ({
        key: a.key ?? 'other',
        name: a.key === null ? NOT_AN_AGENT : a.name,
        count: plural(a.calls, 'call'),
        cost: a.cost,
      }))}
    />
  )
}

export function ChannelList({ data, series }: { data: AiUsageReport; series: Series[] }) {
  return (
    <ShareList
      label="Spend by channel"
      total={data.total.cost}
      series={series}
      lines={data.channels.map((c) => ({
        key: c.channel ?? 'none',
        name: c.channel ? USAGE_CHANNEL_LABELS[c.channel] : NOT_A_CHANNEL,
        count: c.channel && c.channel !== 'test' ? plural(c.chats, 'chat') : plural(c.calls, 'call'),
        cost: c.cost,
      }))}
    />
  )
}

export function ModelList({
  data,
  series,
  onPrice,
}: {
  data: AiUsageReport
  series: Series[]
  onPrice: (model: AiUsageModel) => void
}) {
  const colors = new Map(series.map((s) => [s.key, s.className]))
  return (
    <div className="no-scrollbar -mx-4 overflow-x-auto px-4 md:mx-0 md:px-0">
      <table aria-label="Spend by model" className="w-full min-w-100 text-[13px]">
        <thead className="text-xs text-muted-foreground">
          <tr>
            <th className="pb-1 text-start font-normal">Model</th>
            <th className="pb-1 ps-3 text-end font-normal">Calls</th>
            <th className="pb-1 ps-3 text-end font-normal">Tokens</th>
            <th className="pb-1 ps-3 text-end font-normal">Cost</th>
            <th className="pb-1 ps-3 text-end font-normal">Price</th>
          </tr>
        </thead>
        <tbody>
          {data.models.map((m) => (
            <tr key={`${m.provider}/${m.model}`}>
              <td className="py-2.5">
                <span className="flex min-w-0 items-center gap-2">
                  <span
                    className={cn(
                      'size-2.5 shrink-0 rounded-[3px]',
                      colors.get(`${m.provider}/${m.model}`) ?? OTHER_COLOR,
                    )}
                  />
                  <span className="truncate font-medium text-foreground">{m.model}</span>
                </span>
              </td>
              <td className="py-2.5 ps-3 text-end tabular-nums">{m.calls.toLocaleString()}</td>
              <td className="py-2.5 ps-3 text-end whitespace-nowrap tabular-nums">
                <span title={`${compact(m.inputTokens)} in · ${compact(m.outputTokens)} out`}>
                  {byDuration(m) ? minutes(m.audioSeconds) : compact(m.inputTokens + m.outputTokens)}
                </span>
              </td>
              <td className="py-2.5 ps-3 text-end font-medium text-foreground tabular-nums">
                {m.cost === null ? '—' : formatUsd(m.cost)}
              </td>
              <td className="py-2.5 ps-3 text-end">
                {byDuration(m) ? null : (
                  <button
                    type="button"
                    onClick={() => onPrice(m)}
                    title="Price per million tokens"
                    className={cn(
                      'rounded-sm text-xs whitespace-nowrap tabular-nums hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                      m.price
                        ? 'text-foreground'
                        : m.unpriced > 0
                          ? 'font-medium text-warning-foreground'
                          : 'text-muted-foreground',
                    )}
                  >
                    {m.price ? `$${m.price.input} / $${m.price.output}` : m.unpriced > 0 ? 'Set' : 'Edit'}
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** The chats and routine runs that cost most, each opening where it happened. */
export function TopCosts({ top }: { top: AiUsageTop[] }) {
  if (top.length === 0) return <p className="py-4 text-muted-foreground">No chats or routine runs yet.</p>
  const row =
    '-mx-2 flex items-center gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:outline-none'
  return (
    <ol aria-label="Top costs" className="flex flex-col">
      {top.map((t) => {
        const body = (
          <>
            <span className="min-w-0 flex-1 truncate">
              <span className="font-medium text-foreground">{t.name}</span>
              <span className="text-xs text-muted-foreground">
                {' · '}
                {t.kind === 'chat' ? (t.channel ? channelMeta[t.channel].label : 'Chat') : 'Routine'} ·{' '}
                {format(parseISO(t.at), 'd MMM')}
              </span>
            </span>
            <span className="font-medium text-foreground tabular-nums">{formatUsd(t.cost)}</span>
            <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
          </>
        )
        return (
          <li key={`${t.kind}-${t.id}`}>
            {t.kind === 'chat' ? (
              <Link to="/inbox/$conversationId" params={{ conversationId: t.id }} className={row}>
                {body}
              </Link>
            ) : (
              <Link
                to="/routines/$routineId/runs/$runId"
                params={{ routineId: t.routineId, runId: t.id }}
                className={row}
              >
                {body}
              </Link>
            )}
          </li>
        )
      })}
    </ol>
  )
}
