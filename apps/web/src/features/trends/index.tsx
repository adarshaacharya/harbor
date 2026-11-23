import {
  MARKET_DISMISS_REASONS,
  type MarketClaim,
  type MarketDismissReason,
  type MarketFinding,
  type MarketIdea,
  type MarketReport,
  type MarketReportRow,
  type MarketStep,
} from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useSearch } from '@tanstack/react-router'
import { format, formatDistanceToNowStrict } from 'date-fns'
import {
  ArrowDownRight,
  ArrowUpRight,
  Boxes,
  Check,
  ChevronDown,
  ChevronLeft,
  Circle,
  MessageCircle,
  Minus,
  PackagePlus,
  PenLine,
  Plus,
  RotateCw,
  Tag,
  TrendingUp,
  X,
} from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { toast } from 'sonner'
import { PageHeader } from '@/components/layout/page-header'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { openAssistant } from '@/features/assistant/open'
import { answerMarketPlan, marketReportQuery, marketReportsQuery, setMarketIdea, startMarketReport } from '@/lib/api'
import { cn } from '@/lib/utils'

/**
 * Market trends (Products → Trends): reports the AI researched on the web and in the shop's own data. A list on the
 * left (Linear), the report on the right: the plan to OK first (Gemini's "Start research"), live steps while it
 * works, then a short summary, up to five ideas to act on or dismiss (Shopify Sidekick's cards) and findings with
 * their sources as site chips (Perplexity).
 */
export function Trends() {
  const { report: open } = useSearch({ from: '/_authenticated/products/trends' })
  const navigate = useNavigate({ from: '/products/trends' })
  const queryClient = useQueryClient()
  const { data: reports } = useQuery(marketReportsQuery())
  const [asking, setAsking] = useState(false)
  const select = (id?: string) => navigate({ search: { report: id }, replace: true })
  const start = useMutation({
    mutationFn: (question: string) => startMarketReport(question),
    onSuccess: ({ id }) => {
      setAsking(false)
      void queryClient.invalidateQueries({ queryKey: ['trends'] })
      select(id)
    },
    onError: (err) => toast.error(err.message),
  })
  const current = open ?? reports?.[0]?.id

  return (
    <div className="flex min-h-0 flex-1 flex-col text-[13px]">
      <PageHeader
        title="Trends"
        description="What's new and selling in your market, with sources."
        back={{ to: '/products', label: 'Products' }}
        actions={
          <Button onClick={() => setAsking(true)} className="max-md:h-10">
            <Plus data-icon="inline-start" />
            New report
          </Button>
        }
      />
      {asking && <AskBar busy={start.isPending} onAsk={(q) => start.mutate(q)} onClose={() => setAsking(false)} />}
      <div className="flex min-h-0 flex-1">
        {/* Phones show one at a time: the list, or the report picked from it. */}
        <ReportList
          reports={reports}
          current={current}
          onSelect={select}
          onNew={() => setAsking(true)}
          className={open ? 'max-md:hidden' : 'max-md:w-full max-md:border-e-0'}
        />
        <div className={cn('min-w-0 flex-1 overflow-y-auto', !open && 'max-md:hidden')}>
          {open && (
            <Button variant="ghost" size="sm" className="ms-3 mt-3 md:hidden" onClick={() => select(undefined)}>
              <ChevronLeft data-icon="inline-start" />
              All reports
            </Button>
          )}
          {current ? (
            <ReportView key={current} id={current} onRunAgain={(q) => start.mutate(q)} running={start.isPending} />
          ) : reports ? null : (
            <Skeleton className="m-6 h-40" />
          )}
        </div>
      </div>
    </div>
  )
}

function AskBar({ busy, onAsk, onClose }: { busy: boolean; onAsk: (q: string) => void; onClose: () => void }) {
  const [question, setQuestion] = useState('')
  return (
    <form
      className="flex gap-2 border-b px-4 py-3 md:px-6"
      onSubmit={(e) => {
        e.preventDefault()
        if (question.trim().length >= 3) onAsk(question.trim())
      }}
    >
      <Input
        autoFocus
        aria-label="What to look into"
        placeholder="What's selling in my category this month?"
        value={question}
        onChange={(e) => setQuestion(e.target.value)}
        className="h-9 max-w-xl"
      />
      <Button type="submit" disabled={busy || question.trim().length < 3}>
        {busy ? <Spinner /> : 'Plan it'}
      </Button>
      <Button type="button" variant="ghost" onClick={onClose}>
        Cancel
      </Button>
    </form>
  )
}

const STATUS: Record<MarketReportRow['status'], string> = {
  planning: 'Planning',
  waiting: 'Waiting for you',
  researching: 'Researching',
  ready: 'Ready',
  failed: "Couldn't finish",
  declined: 'Not run',
}

function ReportList({
  reports,
  current,
  onSelect,
  onNew,
  className,
}: {
  reports: MarketReportRow[] | undefined
  current: string | undefined
  onSelect: (id: string) => void
  onNew: () => void
  className?: string
}) {
  if (!reports) return <Skeleton className="m-3 h-40 w-72" />
  return (
    <nav aria-label="Reports" className={cn('w-72 shrink-0 overflow-y-auto border-e', className)}>
      {reports.length === 0 ? (
        <div className="flex flex-col items-start gap-2 p-4 text-muted-foreground">
          No reports yet. Ask what's selling in your category.
          <Button size="sm" variant="outline" onClick={onNew}>
            New report
          </Button>
        </div>
      ) : (
        <ul className="flex flex-col p-1.5">
          {reports.map((r) => (
            <li key={r.id}>
              <button
                type="button"
                onClick={() => onSelect(r.id)}
                className={cn(
                  'flex w-full flex-col gap-0.5 rounded-md px-2.5 py-2 text-start hover:bg-accent/60',
                  r.id === current && 'bg-accent',
                )}
              >
                <span className="truncate font-medium text-foreground">{r.title ?? r.question}</span>
                <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  {format(new Date(r.createdAt), 'd MMM')} ·{' '}
                  <span
                    className={cn(
                      r.status === 'waiting' && 'text-warning-foreground',
                      r.status === 'failed' && 'text-destructive',
                    )}
                  >
                    {r.status === 'ready'
                      ? r.ideasOpen
                        ? `${r.ideasOpen} ${r.ideasOpen === 1 ? 'idea' : 'ideas'}`
                        : `${r.findings} findings`
                      : STATUS[r.status]}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </nav>
  )
}

function ReportView({
  id,
  onRunAgain,
  running,
}: {
  id: string
  onRunAgain: (question: string) => void
  running: boolean
}) {
  const { data: r } = useQuery(marketReportQuery(id))
  if (!r) return <Skeleton className="m-6 h-60" />
  const domains = new Set(r.claims.map((c) => c.domain)).size
  return (
    <article className="mx-auto flex max-w-3xl flex-col gap-6 px-5 py-6 md:px-8">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="text-lg font-semibold tracking-tight">{r.title ?? r.question}</h2>
          <p className="text-xs text-muted-foreground">
            {r.question} · {format(new Date(r.createdAt), 'd MMM, HH:mm')}
            {r.status === 'ready' && ` · ${domains} ${domains === 1 ? 'site' : 'sites'}`}
            {r.costUsd > 0 && ` · $${r.costUsd.toFixed(2)}`}
          </p>
        </div>
        <div className="flex gap-1.5">
          {r.status === 'ready' && r.findingsList.length > 0 && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                openAssistant(`About the market trends report "${r.title ?? r.question}" (report ${r.id}): `)
              }
            >
              <MessageCircle data-icon="inline-start" />
              Ask about it
            </Button>
          )}
          {(r.status === 'ready' || r.status === 'failed' || r.status === 'declined') && (
            <Button size="sm" variant="outline" disabled={running} onClick={() => onRunAgain(r.question)}>
              <RotateCw data-icon="inline-start" />
              Run again
            </Button>
          )}
        </div>
      </header>

      {r.status === 'waiting' && r.brief ? (
        <PlanCard report={r} />
      ) : r.status === 'planning' || r.status === 'researching' ? (
        <Progress steps={r.steps} />
      ) : r.status === 'failed' ? (
        <p className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-destructive">
          {r.error ?? 'It stopped partway.'} Run it again.
        </p>
      ) : r.status === 'declined' ? (
        <p className="text-muted-foreground">You didn't run this plan.</p>
      ) : (
        <Ready report={r} />
      )}
    </article>
  )
}

/** The plan, to OK before any search: drop questions you don't want, then start. Silence means it never runs. */
function PlanCard({ report: r }: { report: MarketReport }) {
  const queryClient = useQueryClient()
  const brief = r.brief
  const [kept, setKept] = useState(() => new Set(brief?.questions.map((_, i) => i)))
  const answer = useMutation({
    mutationFn: (approved: boolean) =>
      answerMarketPlan(
        r.id,
        approved,
        approved && brief ? { ...brief, questions: brief.questions.filter((_, i) => kept.has(i)) } : undefined,
      ),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['trends'] }),
    onError: (err) => toast.error(err.message),
  })
  if (!brief) return null
  const searches = brief.questions.filter((_, i) => kept.has(i)).flatMap((q) => q.queries).length
  return (
    <section aria-label="Plan" className="flex flex-col gap-3 rounded-[10px] border p-4">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="font-semibold">What the AI will look into</h3>
        <span className="text-xs text-muted-foreground">News from the last {brief.windowDays} days</span>
      </div>
      <ul className="flex flex-col gap-2.5">
        {brief.questions.map((q, i) => (
          <li key={q.question} className="flex items-start gap-2.5">
            <Checkbox
              aria-label={q.question}
              className="mt-0.5"
              checked={kept.has(i)}
              onCheckedChange={() =>
                setKept((k) => {
                  const next = new Set(k)
                  if (next.has(i)) next.delete(i)
                  else next.add(i)
                  return next
                })
              }
            />
            <span className="flex flex-col gap-0.5">
              <span className={cn(!kept.has(i) && 'text-muted-foreground line-through')}>{q.question}</span>
              <span className="text-xs text-muted-foreground">Searches: {q.queries.join(' · ')}</span>
            </span>
          </li>
        ))}
      </ul>
      <div className="flex items-center gap-2 border-t pt-3">
        <Button disabled={answer.isPending || kept.size === 0} onClick={() => answer.mutate(true)}>
          Start research
        </Button>
        <Button variant="ghost" disabled={answer.isPending} onClick={() => answer.mutate(false)}>
          Don't run
        </Button>
        <span className="ms-auto text-xs text-muted-foreground">
          {searches} {searches === 1 ? 'search' : 'searches'} · a few minutes
        </span>
      </div>
    </section>
  )
}

const STEP_LABELS: Record<MarketStep['key'], (n: number | null) => string> = {
  brief: (n) => (n ? `Planned ${n} questions` : 'Planning'),
  approve: () => 'Your OK',
  search: (n) => (n !== null ? `Searched the web · ${n} results` : 'Searching the web'),
  read: (n) => (n !== null ? `Read the pages · ${n} quotes checked` : 'Reading the pages'),
  ours: (n) => (n !== null ? `Your own data · ${n} signals` : 'Your chats, sales and rivals'),
  write: (n) => (n !== null ? `Wrote ${n} findings` : 'Writing it up'),
}

/** Live steps while it works (Perplexity Labs' task list); safe to leave, the bell says when it's ready. */
function Progress({ steps }: { steps: MarketStep[] }) {
  return (
    <section aria-label="Progress" className="flex flex-col gap-3 rounded-[10px] border p-4">
      <ol className="flex flex-col gap-2">
        {steps.map((s) => (
          <li
            key={s.key}
            className={cn('flex items-center gap-2.5', s.status === 'waiting' && 'text-muted-foreground')}
          >
            {s.status === 'done' ? (
              <Check className="size-4 text-success-foreground" />
            ) : s.status === 'running' ? (
              <Spinner className="size-4" />
            ) : s.status === 'skipped' ? (
              <Minus className="size-4 text-muted-foreground" />
            ) : (
              <Circle className="size-4 text-muted-foreground/50" />
            )}
            <span>{STEP_LABELS[s.key](s.count)}</span>
            {s.note && <span className="text-xs text-muted-foreground">· {s.note}</span>}
          </li>
        ))}
      </ol>
      <p className="text-xs text-muted-foreground">
        Takes a few minutes. You can leave; we'll tell you when it's ready.
      </p>
    </section>
  )
}

function Ready({ report: r }: { report: MarketReport }) {
  const open = r.ideas.filter((i) => i.status !== 'dismissed')
  const archived = r.ideas.filter((i) => i.status === 'dismissed')
  if (r.findingsList.length === 0)
    return (
      <p className="text-muted-foreground">
        Not enough news about this yet. {r.webNote ?? 'Try a broader question, or add competitors to watch.'}
      </p>
    )
  return (
    <>
      {r.summary && <p className="text-[14px] leading-relaxed">{r.summary}</p>}
      {r.webNote && <p className="text-xs text-muted-foreground">{r.webNote}</p>}
      {open.length > 0 && (
        <section aria-label="Ideas" className="flex flex-col gap-2">
          <h3 className="font-semibold">Ideas</h3>
          <div className="grid gap-2 md:grid-cols-2">
            {open.map((idea) => (
              <IdeaCard key={idea.id} report={r} idea={idea} />
            ))}
          </div>
        </section>
      )}
      <section aria-label="Findings" className="flex flex-col gap-2">
        <h3 className="font-semibold">What we found</h3>
        <ul className="divide-y overflow-hidden rounded-[10px] border">
          {r.findingsList.map((f) => (
            <FindingRow key={f.title} finding={f} report={r} />
          ))}
        </ul>
      </section>
      {r.claims.length > 0 && <Sources claims={r.claims} />}
      {archived.length > 0 && <Archived report={r} ideas={archived} />}
    </>
  )
}

const IDEA: Record<MarketIdea['kind'], { icon: typeof Plus; label: string; ask: string }> = {
  add_product: { icon: PackagePlus, label: 'Add product', ask: 'Draft the product for me to check.' },
  restock: { icon: Boxes, label: 'Restock', ask: 'Draft a restock order for me to approve.' },
  post: { icon: PenLine, label: 'Post idea', ask: 'Write a post for me to approve.' },
  price_check: { icon: Tag, label: 'Price check', ask: "Check my price against rivals' and suggest one." },
}

/** One idea (Shopify Sidekick's card): do it hands off to the assistant with the facts; dismiss asks why. */
function IdeaCard({ report: r, idea }: { report: MarketReport; idea: MarketIdea }) {
  const queryClient = useQueryClient()
  const kind = IDEA[idea.kind]
  const finding = r.findingsList[idea.finding]
  const set = useMutation({
    mutationFn: (v: { status: MarketIdea['status']; reason?: MarketDismissReason }) =>
      setMarketIdea(r.id, idea.id, v.status, v.reason),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['trends'] }),
    onError: (err) => toast.error(err.message),
  })
  const doIt = () => {
    const sources = finding?.claimIds
      .flatMap((cid) => r.claims.find((c) => c.id === cid) ?? [])
      .map((c) => `${c.domain}: "${c.quote}"`)
      .join('; ')
    openAssistant(
      `From the market trends report "${r.title ?? r.question}": ${idea.title}. ${idea.why}${finding ? ` (${finding.title})` : ''}.${sources ? ` Sources: ${sources}.` : ''} ${kind.ask}`,
    )
    set.mutate({ status: 'done' })
  }
  return (
    <div className={cn('flex flex-col gap-2 rounded-[10px] border p-3', idea.status === 'done' && 'opacity-60')}>
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <kind.icon className="size-3.5" />
        {kind.label}
        {idea.status === 'done' && <span className="ms-auto text-success-foreground">Handed to the assistant</span>}
        {idea.status === 'open' && (
          <DismissButton onDismiss={(reason) => set.mutate({ status: 'dismissed', reason })} />
        )}
      </div>
      <span className="font-medium">{idea.title}</span>
      <span className="text-xs text-muted-foreground">{idea.why}</span>
      {idea.status === 'open' && (
        <Button size="sm" variant="outline" className="self-start" onClick={doIt}>
          Do it
        </Button>
      )}
    </div>
  )
}

function DismissButton({ onDismiss }: { onDismiss: (reason?: MarketDismissReason) => void }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button size="icon-xs" variant="ghost" className="ms-auto" aria-label="Dismiss">
          <X />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-48 p-1">
        <p className="px-2 py-1.5 text-xs text-muted-foreground">Why not? The next report learns from it.</p>
        {(Object.entries(MARKET_DISMISS_REASONS) as [MarketDismissReason, string][]).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => onDismiss(key)}
            className="w-full rounded-md px-2 py-1.5 text-start text-[13px] hover:bg-accent"
          >
            {label}
          </button>
        ))}
      </PopoverContent>
    </Popover>
  )
}

const DIRECTION: Record<MarketFinding['direction'], { icon: typeof Plus; label: string; tone: string }> = {
  rising: { icon: ArrowUpRight, label: 'Rising', tone: 'bg-success/12 text-success-foreground' },
  new: { icon: TrendingUp, label: 'New', tone: 'bg-ai-soft text-ai' },
  steady: { icon: Minus, label: 'Steady', tone: 'bg-muted text-muted-foreground' },
  fading: { icon: ArrowDownRight, label: 'Fading', tone: 'bg-warning/12 text-warning-foreground' },
}
const STANCE: Record<MarketFinding['stance'], string> = {
  try: 'Worth trying',
  stock_up: 'Stock up',
  watch: 'Keep an eye on it',
  clear_stock: 'Clear stock',
}

/** One finding (Google Trends' row, WGSN's stance): direction, what to do, and its evidence as site chips. */
function FindingRow({ finding: f, report: r }: { finding: MarketFinding; report: MarketReport }) {
  const [open, setOpen] = useState(false)
  const cited = f.claimIds.flatMap((id) => r.claims.find((c) => c.id === id) ?? [])
  const mine = f.ownIds.flatMap((id) => r.own.find((o) => o.id === id) ?? [])
  const dir = DIRECTION[f.direction]
  const sites = [...new Set(cited.map((c) => c.domain))]
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex w-full items-start gap-3 px-3.5 py-3 text-start hover:bg-accent/40"
      >
        <span
          className={cn(
            'mt-0.5 inline-flex items-center gap-1 rounded-full px-1.75 py-px text-[11.5px] font-medium',
            dir.tone,
          )}
        >
          <dir.icon className="size-3" />
          {dir.label}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="font-medium">{f.title}</span>
          <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            <span>{STANCE[f.stance]}</span>·<span>{f.strength === 'strong' ? 'Strong signal' : 'Some signal'}</span>
            {f.seasonal && (
              <>
                · <span>{f.seasonal}</span>
              </>
            )}
            {sites.slice(0, 2).map((d) => (
              <Chip key={d}>{d}</Chip>
            ))}
            {sites.length > 2 && <Chip>+{sites.length - 2}</Chip>}
            {mine.length > 0 && <Chip>Your shop · {mine.length}</Chip>}
          </span>
        </span>
        <ChevronDown
          className={cn('mt-1 size-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')}
        />
      </button>
      {open && (
        <div className="flex flex-col gap-2 px-3.5 pb-3 ps-[calc(0.875rem+76px)]">
          {cited.map((c) => (
            <blockquote key={c.id} className="flex flex-col gap-0.5 border-s-2 ps-3">
              <span>“{c.quote}”</span>
              <a
                href={c.url}
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs text-muted-foreground hover:underline"
              >
                {c.domain}
                {c.publishedAt && ` · ${format(new Date(c.publishedAt), 'd MMM yyyy')}`}
              </a>
            </blockquote>
          ))}
          {mine.map((o) => (
            <p key={o.id} className="flex items-center gap-1.5 text-xs">
              <Chip>Your shop</Chip>
              {o.text}
            </p>
          ))}
        </div>
      )}
    </li>
  )
}

const Chip = ({ children }: { children: ReactNode }) => (
  <span className="inline-flex items-center rounded-full border bg-background px-1.75 py-px text-[11px] text-muted-foreground">
    {children}
  </span>
)

function Sources({ claims }: { claims: MarketClaim[] }) {
  const [open, setOpen] = useState(false)
  const pages = [...new Map(claims.map((c) => [c.url, c])).values()]
  return (
    <section aria-label="Sources" className="flex flex-col gap-2">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="flex items-center gap-1.5 self-start font-semibold"
      >
        Sources · {pages.length}
        <ChevronDown className={cn('size-4 text-muted-foreground transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <ol className="flex list-decimal flex-col gap-1 ps-5 text-muted-foreground">
          {pages.map((c) => (
            <li key={c.url}>
              <a href={c.url} target="_blank" rel="noopener noreferrer" className="hover:underline">
                {c.domain} · {c.title}
              </a>
              {c.publishedAt && ` · ${formatDistanceToNowStrict(new Date(c.publishedAt), { addSuffix: true })}`}
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}

/** Dismissed ideas stay here (Klaviyo's Archived tab), with why; put one back if it was a mistake. */
function Archived({ report: r, ideas }: { report: MarketReport; ideas: MarketIdea[] }) {
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  const restore = useMutation({
    mutationFn: (ideaId: string) => setMarketIdea(r.id, ideaId, 'open'),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['trends'] }),
  })
  return (
    <section aria-label="Archived" className="flex flex-col gap-2 text-muted-foreground">
      <button type="button" onClick={() => setOpen(!open)} className="flex items-center gap-1.5 self-start">
        Dismissed · {ideas.length}
        <ChevronDown className={cn('size-4 transition-transform', open && 'rotate-180')} />
      </button>
      {open &&
        ideas.map((i) => (
          <div key={i.id} className="flex items-center gap-2">
            <span className="line-through">{i.title}</span>
            {i.dismissReason && <span className="text-xs">· {MARKET_DISMISS_REASONS[i.dismissReason]}</span>}
            <Button size="xs" variant="ghost" className="ms-auto" onClick={() => restore.mutate(i.id)}>
              Put back
            </Button>
          </div>
        ))}
    </section>
  )
}
