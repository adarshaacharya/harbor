import { formatMoney, type InsightsRange, type PostInsights } from '@harbor/shared'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { format, parseISO } from 'date-fns'
import { ArrowDown, ArrowUp, Lightbulb, Type } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { openAssistant } from '@/features/assistant/open'
import { LineChart } from '@/features/reports/charts'
import { postFindingsQuery, postInsightsQuery } from '@/lib/api'
import { cn } from '@/lib/utils'
import { CHANNEL_ICON, CHANNEL_TINT } from './composer'

const RANGES: { key: InsightsRange; label: string }[] = [
  { key: '7d', label: '7 days' },
  { key: '30d', label: '30 days' },
  { key: 'month', label: 'This month' },
]

const day = (d: string) => format(parseISO(d), 'd MMM')
const n = (v: number) => Math.round(v).toLocaleString()

/**
 * How posts did: what worked (the AI's read of the numbers, each with a request to send it), totals against the
 * period before, likes per day, post to sale, followers, top posts, best times and each account.
 */
export function PostInsightsView({ range, onRange }: { range: InsightsRange; onRange: (r: InsightsRange) => void }) {
  const { data, isPending } = useQuery(postInsightsQuery(range))
  return (
    <div className="flex flex-col gap-4 px-4 pt-1 pb-10 md:px-6">
      <div className="flex flex-wrap items-center gap-2">
        <fieldset aria-label="Period" className="flex rounded-lg bg-muted p-0.5 text-xs">
          {RANGES.map((r) => (
            <button
              key={r.key}
              type="button"
              aria-pressed={range === r.key}
              onClick={() => onRange(r.key)}
              className={cn(
                'rounded-md px-2.5 py-1 text-muted-foreground hover:text-foreground',
                range === r.key && 'bg-background text-foreground shadow-xs',
              )}
            >
              {r.label}
            </button>
          ))}
        </fieldset>
        {data && (
          <span className="text-xs text-muted-foreground">
            {day(data.from)} – {day(data.to)} vs {day(data.previous.from)} – {day(data.previous.to)}
          </span>
        )}
      </div>
      {isPending || !data ? (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-24 rounded-xl" />
          <Skeleton className="h-64 rounded-xl" />
        </div>
      ) : (
        <Body data={data} range={range} />
      )}
    </div>
  )
}

function Body({ data, range }: { data: PostInsights; range: InsightsRange }) {
  const money = (v: number) => formatMoney(v, data.currency)
  const t = data.totals
  return (
    <>
      <Findings range={range} />
      <div className="grid grid-cols-2 gap-2.5 @min-[640px]/posts:grid-cols-3 @min-[1000px]/posts:grid-cols-6">
        <Tile label="Posts" value={t.posts.now} before={t.posts.before} />
        <Tile label="Followers" value={t.followers.now} before={t.followers.before} absolute />
        <Tile label="Likes" value={t.likes.now} before={t.likes.before} />
        <Tile label="Comments" value={t.comments.now} before={t.comments.before} />
        <Tile label="Views" value={t.views.now} before={t.views.before} />
        <Tile
          label="Sales from posts"
          value={t.sales.now}
          before={t.sales.before}
          format={money}
          note={`${t.orders.now} ${t.orders.now === 1 ? 'order' : 'orders'}`}
        />
      </div>

      <div className="flex flex-col gap-4 @min-[1000px]/posts:flex-row">
        <Card title="Likes per day" className="@min-[1000px]/posts:flex-[2]">
          <div className="flex gap-3 text-xs text-muted-foreground">
            <span className="flex items-center gap-1.5">
              <span className="h-0.5 w-4 rounded bg-primary" />
              This period
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-4 border-t-2 border-dashed border-muted-foreground/60" />
              The one before
            </span>
          </div>
          <LineChart
            label="Likes per day, this period and the one before"
            valueLabel="Likes"
            beforeLabel="Same day before"
            points={data.likesPerDay.map((p) => ({
              key: p.day,
              label: range === '7d' ? format(parseISO(p.day), 'EEE') : day(p.day),
              title: format(parseISO(p.day), 'EEEE d MMM'),
              value: p.likes,
              before: p.before,
            }))}
          />
        </Card>
        <Card title="From post to sale" className="@min-[1000px]/posts:flex-1">
          <Funnel
            steps={[
              { label: 'Views', value: t.views.now, text: n(t.views.now) },
              { label: 'Orders of posted products', value: t.orders.now, text: n(t.orders.now) },
            ]}
          />
          <div className="flex justify-between border-t pt-2.5 text-sm">
            <span>Sales</span>
            <span className="font-semibold text-foreground tabular-nums">{money(t.sales.now)}</span>
          </div>
          <p className="text-[11px] text-muted-foreground">
            Orders of a product a post showed, within {data.saleWindowDays} days of the post.
          </p>
        </Card>
      </div>

      <Followers data={data} range={range} />

      <div className="flex flex-col gap-4 @min-[1000px]/posts:flex-row">
        <TopPosts data={data} money={money} />
        <BestTimes data={data} />
      </div>

      <Accounts data={data} />
      <AskBox />
    </>
  )
}

function Card({ title, className, children }: { title: string; className?: string; children: React.ReactNode }) {
  return (
    <section className={cn('relative flex min-w-0 flex-col gap-3 rounded-xl border p-4', className)}>
      <h2 className="text-sm font-semibold text-foreground">{title}</h2>
      {children}
    </section>
  )
}

/** One total, with how it moved against the period before. */
function Tile({
  label,
  value,
  before,
  format: show = n,
  absolute,
  note,
}: {
  label: string
  value: number
  before: number
  format?: (v: number) => string
  /** Show the change as a number (followers gained), not a percentage. */
  absolute?: boolean
  note?: string
}) {
  const diff = value - before
  const pct = before ? Math.round((diff / before) * 100) : null
  const change = absolute ? n(Math.abs(diff)) : pct === null ? (value ? 'new' : '') : pct ? `${Math.abs(pct)}%` : ''
  return (
    <div className="flex flex-col gap-1 rounded-xl border p-3">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="text-xl font-semibold text-foreground tabular-nums">{show(value)}</span>
      <span className="flex items-center gap-1.5 text-xs">
        {diff !== 0 && change && (
          <span
            className={cn(
              'flex items-center gap-0.5 font-medium tabular-nums',
              diff > 0 ? 'text-success-foreground' : 'text-destructive',
            )}
          >
            {diff > 0 ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />}
            {change}
          </span>
        )}
        {note && <span className="text-muted-foreground">{note}</span>}
      </span>
    </div>
  )
}

/** Steps from views to orders; each bar's width against the first, so the drop shows. */
function Funnel({ steps }: { steps: { label: string; value: number; text: string }[] }) {
  const first = steps[0]?.value || 1
  return (
    <ol className="flex flex-col gap-2.5">
      {steps.map((s, i) => {
        const prev = steps[i - 1]
        return (
          <li key={s.label} className="flex flex-col gap-1">
            {prev && prev.value > 0 && (
              <span className="text-[11px] text-muted-foreground">
                {((s.value / prev.value) * 100).toFixed(s.value / prev.value < 0.01 ? 2 : 1)}% of those
              </span>
            )}
            <span className="flex justify-between text-sm">
              <span>{s.label}</span>
              <span className="font-medium text-foreground tabular-nums">{s.text}</span>
            </span>
            <span className="h-2 rounded-full bg-muted">
              <span
                className="block h-2 rounded-full bg-primary"
                style={{ width: `${Math.max(s.value ? 2 : 0, (s.value / first) * 100)}%` }}
              />
            </span>
          </li>
        )
      })}
    </ol>
  )
}

/** The AI's read of the numbers: each finding with its request, sent to the AI with one tap. */
function Findings({ range }: { range: InsightsRange }) {
  const { data, isPending } = useQuery(postFindingsQuery(range))
  if (!isPending && !data?.findings.length) return null
  return (
    <section className="flex flex-col gap-2.5 rounded-xl border border-ai/25 bg-ai-soft/50 p-4">
      <h2 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
        <Lightbulb className="size-4 text-ai" />
        What worked
      </h2>
      {isPending ? (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-5 w-3/4" />
          <Skeleton className="h-5 w-2/3" />
        </div>
      ) : (
        <ul className="flex flex-col gap-2">
          {data?.findings.map((f) => (
            <li key={f.text} className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <span className="min-w-60 flex-1 text-foreground">{f.text}</span>
              <Button variant="outline" size="sm" className="bg-background" onClick={() => openAssistant(f.ask)}>
                {f.ask}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function Followers({ data, range }: { data: PostInsights; range: InsightsRange }) {
  const counts = data.followersPerDay.map((p) => p.followers)
  const low = Math.min(...counts)
  const top = Math.max(...data.accounts.map((a) => a.followers ?? 0), 1)
  const gained = data.totals.followers.now - data.totals.followers.before
  return (
    <Card title="Followers">
      <div className="flex flex-col gap-5 @min-[1000px]/posts:flex-row">
        <div className="min-w-0 @min-[1000px]/posts:flex-[3]">
          <p className="mb-2 text-xs text-muted-foreground">
            <span className="text-lg font-semibold text-foreground tabular-nums">{n(data.totals.followers.now)}</span>
            {gained !== 0 && (
              <span className={cn('ms-2', gained > 0 ? 'text-success-foreground' : 'text-destructive')}>
                {gained > 0 ? '+' : '−'}
                {n(Math.abs(gained))} this period
              </span>
            )}
          </p>
          {counts.some((c) => c > 0) ? (
            <LineChart
              label="Followers per day"
              valueLabel="Followers"
              floor={Math.max(0, Math.floor(low * 0.995))}
              points={data.followersPerDay.map((p) => ({
                key: p.day,
                label: range === '7d' ? format(parseISO(p.day), 'EEE') : day(p.day),
                title: format(parseISO(p.day), 'EEEE d MMM'),
                value: p.followers,
              }))}
            />
          ) : (
            <p className="py-10 text-center text-muted-foreground">Followers are counted once a day from today.</p>
          )}
        </div>
        <ul className="flex min-w-0 flex-col gap-3 @min-[1000px]/posts:flex-[2]">
          <li className="text-xs text-muted-foreground">By account</li>
          {data.accounts.map((a) => {
            const Icon = CHANNEL_ICON[a.channel]
            return (
              <li key={a.accountId} className="flex flex-col gap-1.5">
                <span className="flex items-center gap-2">
                  <Icon className={cn('size-3.5 shrink-0', CHANNEL_TINT[a.channel])} />
                  <span className="min-w-0 flex-1 truncate">{a.name}</span>
                  <span className="font-medium text-foreground tabular-nums">
                    {a.followers === null ? '–' : n(a.followers)}
                  </span>
                  {a.followersGained ? (
                    <span
                      className={cn(
                        'w-10 text-end text-xs tabular-nums',
                        a.followersGained > 0 ? 'text-success-foreground' : 'text-destructive',
                      )}
                    >
                      {a.followersGained > 0 ? '+' : '−'}
                      {Math.abs(a.followersGained)}
                    </span>
                  ) : (
                    <span className="w-10" />
                  )}
                </span>
                <span className="h-1.5 rounded-full bg-muted">
                  <span
                    className="block h-1.5 rounded-full bg-primary"
                    style={{ width: `${((a.followers ?? 0) / top) * 100}%` }}
                  />
                </span>
              </li>
            )
          })}
        </ul>
      </div>
    </Card>
  )
}

const SORTS = [
  { key: 'likes', label: 'Likes' },
  { key: 'comments', label: 'Comments' },
  { key: 'sales', label: 'Sales' },
] as const

function TopPosts({ data, money }: { data: PostInsights; money: (v: number) => string }) {
  const [by, setBy] = useState<(typeof SORTS)[number]['key']>('likes')
  const top = [...data.topPosts].sort((a, b) => b[by] - a[by]).slice(0, 6)
  return (
    <Card title="Top posts" className="@min-[1000px]/posts:flex-[2]">
      <fieldset aria-label="Sort by" className="-mt-1 flex self-start rounded-lg bg-muted p-0.5 text-xs">
        {SORTS.map((s) => (
          <button
            key={s.key}
            type="button"
            aria-pressed={by === s.key}
            onClick={() => setBy(s.key)}
            className={cn(
              'rounded-md px-2.5 py-1 text-muted-foreground hover:text-foreground',
              by === s.key && 'bg-background text-foreground shadow-xs',
            )}
          >
            {s.label}
          </button>
        ))}
      </fieldset>
      {top.length ? (
        <ol className="grid grid-cols-1 gap-2.5 @min-[520px]/posts:grid-cols-2 @min-[1200px]/posts:grid-cols-3">
          {top.map((p, i) => (
            <li key={p.id}>
              <Link
                to="/posts"
                search={{ tab: 'posts', filter: 'posted', post: p.id }}
                className="flex h-full flex-col overflow-hidden rounded-lg border transition-shadow hover:shadow-sm"
              >
                <span className="relative block aspect-[4/3] bg-muted">
                  {p.image ? (
                    <img src={p.image} alt="" className="size-full object-cover" />
                  ) : (
                    <span className="flex size-full items-center justify-center text-muted-foreground">
                      <Type className="size-5" />
                    </span>
                  )}
                  <span className="absolute start-1.5 top-1.5 flex items-center gap-1 rounded-md bg-background/95 px-1.5 py-0.5 text-[11px] font-medium">
                    #{i + 1}
                    {p.channels.map((c) => {
                      const Icon = CHANNEL_ICON[c]
                      return <Icon key={c} className={cn('size-3', CHANNEL_TINT[c])} />
                    })}
                  </span>
                </span>
                <span className="flex flex-1 flex-col gap-1 p-2.5">
                  <span className="line-clamp-2 text-xs text-foreground">{p.words || 'Photo post'}</span>
                  <span className="mt-auto text-[11px] text-muted-foreground tabular-nums">
                    {n(p.likes)} likes · {n(p.comments)} comments
                    {p.orders > 0 && ` · ${money(p.sales)}`}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ol>
      ) : (
        <p className="py-8 text-center text-muted-foreground">No posts went out in this period.</p>
      )}
    </Card>
  )
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
// One hue, light to dark; no posts stays neutral so "nothing posted" never reads as "did badly".
const STEPS = ['bg-primary/15', 'bg-primary/35', 'bg-primary/55', 'bg-primary/75', 'bg-primary']
const hour = (h: number) => (h === 0 ? '12a' : h < 12 ? `${h}a` : h === 12 ? '12p' : `${h - 12}p`)

function BestTimes({ data }: { data: PostInsights }) {
  const max = Math.max(...data.bestTimes.flat().map((v) => v ?? 0), 0)
  const step = (v: number) => STEPS[Math.min(STEPS.length - 1, Math.floor((v / (max || 1)) * STEPS.length))]
  return (
    <Card title="Best times to post" className="@min-[1000px]/posts:flex-1">
      <p className="-mt-2 text-xs text-muted-foreground">Likes and comments per post, last 60 days</p>
      <table className="w-full table-fixed border-separate border-spacing-1 text-[11px] text-muted-foreground">
        <caption className="sr-only">Likes and comments per post by weekday and time</caption>
        <thead>
          <tr>
            <th className="w-9" />
            {data.hourBlocks.map((h) => (
              <th key={h} scope="col" className="text-start font-normal">
                {hour(h)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.bestTimes.map((row, d) => (
            <tr key={WEEKDAYS[d]}>
              <th scope="row" className="text-start font-normal">
                {WEEKDAYS[d]}
              </th>
              {row.map((v, b) => (
                <td
                  key={data.hourBlocks[b]}
                  title={
                    v === null
                      ? `${WEEKDAYS[d]} ${hour(data.hourBlocks[b] ?? 0)}: no posts`
                      : `${WEEKDAYS[d]} ${hour(data.hourBlocks[b] ?? 0)}: ${n(v)} per post`
                  }
                  className={cn('h-6 rounded-[3px]', v === null ? 'bg-muted' : step(v))}
                >
                  <span className="sr-only">{v === null ? 'no posts' : n(v)}</span>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
        <span>Fewer</span>
        {STEPS.map((s) => (
          <span key={s} className={cn('h-2 w-4 rounded-[2px]', s)} />
        ))}
        <span>More</span>
        <span className="ms-auto flex items-center gap-1.5">
          <span className="h-2 w-4 rounded-[2px] bg-muted" />
          No posts
        </span>
      </div>
    </Card>
  )
}

function Accounts({ data }: { data: PostInsights }) {
  return (
    <Card title="By account">
      <div className="-mx-4 overflow-x-auto px-4">
        <table className="w-full min-w-[560px] text-sm">
          <thead>
            <tr className="text-start text-xs text-muted-foreground">
              <th className="py-1.5 text-start font-normal">Account</th>
              <th className="text-end font-normal">Posts</th>
              <th className="text-end font-normal">Followers</th>
              <th className="text-end font-normal">Likes</th>
              <th className="text-end font-normal">Comments</th>
              <th className="text-end font-normal" title="Likes and comments per post, against followers">
                Engagement
              </th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {data.accounts.map((a) => {
              const Icon = CHANNEL_ICON[a.channel]
              const counts = a.channel !== 'telegram'
              return (
                <tr key={a.accountId} className="border-t">
                  <td className="py-2.5">
                    <span className="flex items-center gap-2">
                      <Icon className={cn('size-3.5 shrink-0', CHANNEL_TINT[a.channel])} />
                      <span className="truncate text-foreground">{a.name}</span>
                    </span>
                  </td>
                  <td className="text-end">{a.posts}</td>
                  <td className="text-end">
                    {a.followers === null ? '–' : n(a.followers)}
                    {a.followersGained ? (
                      <span
                        className={cn(
                          'ms-1 text-xs',
                          a.followersGained > 0 ? 'text-success-foreground' : 'text-destructive',
                        )}
                      >
                        {a.followersGained > 0 ? '+' : '−'}
                        {Math.abs(a.followersGained)}
                      </span>
                    ) : null}
                  </td>
                  <td className="text-end">{counts ? n(a.likes) : <Muted />}</td>
                  <td className="text-end">{counts ? n(a.comments) : <Muted />}</td>
                  <td className="text-end">{a.engagement === null ? <Muted /> : `${a.engagement.toFixed(1)}%`}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {data.accounts.some((a) => a.channel === 'telegram') && (
        <p className="text-[11px] text-muted-foreground">Telegram doesn’t share likes or views with bots.</p>
      )}
    </Card>
  )
}

const Muted = () => <span className="text-muted-foreground">–</span>

function AskBox() {
  const [question, setQuestion] = useState('')
  const asks = ['How did posts do this month vs last?', 'Which product should I post next?']
  return (
    <section className="flex flex-col gap-2.5 rounded-xl border p-4">
      <label htmlFor="posts-ask" className="text-sm font-semibold text-foreground">
        Ask about your posts
      </label>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          if (question.trim()) openAssistant(question.trim())
        }}
      >
        <input
          id="posts-ask"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Why did comments drop this week?"
          className="h-9 min-w-0 flex-1 rounded-md border bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        />
        <Button type="submit" variant="outline" disabled={!question.trim()}>
          Ask
        </Button>
      </form>
      <div className="flex flex-wrap gap-1.5">
        {asks.map((a) => (
          <button
            key={a}
            type="button"
            onClick={() => openAssistant(a)}
            className="rounded-full border px-2.5 py-1 text-xs text-muted-foreground hover:border-foreground/25 hover:text-foreground"
          >
            {a}
          </button>
        ))}
      </div>
    </section>
  )
}
