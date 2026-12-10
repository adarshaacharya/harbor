import type { AgentsKnows, KnowledgeSource } from '@harbor/shared'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  ArrowRight,
  BookUser,
  FileText,
  Globe,
  GraduationCap,
  type LucideIcon,
  Package,
  PenLine,
  Search,
  Store,
} from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { useLearned } from '@/features/settings/components/learned-tag'
import {
  type Adding,
  AddKnowledgeDialog,
  EditKnowledgeDialog,
  type EntryType,
  entryType,
  KnowledgeList,
  STARTERS,
} from '@/features/settings/knowledge'
import { useAbility } from '@/hooks/use-ability'
import { agentsKnowsQuery, aiSettingsQuery, knowledgeQuery, learningsQuery } from '@/lib/api'
import { cn } from '@/lib/utils'
import { basicsFilled, ShopBasicsDialog } from './ai-profile'

type Filter = 'all' | EntryType

const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'written', label: 'Written' },
  { id: 'learned', label: 'Learned' },
  { id: 'files', label: 'Files' },
]

/**
 * Agents › Knowledge, like a drive: a card for each place the AI learns from (shop basics, products, the shop's notes,
 * what it learned from chats, customers it remembers, pages and files), one line on how often it could answer and what
 * customers ask about, then the entries themselves. The header's New menu adds an entry; with none yet, starters do.
 */
export function KnowledgeTab() {
  const { data: sources, isPending } = useQuery(knowledgeQuery)
  const learned = useLearned('knowledgeSourceId')
  const canEdit = useAbility().can('update', 'Workspace')
  const [filter, setFilter] = useState<Filter>('all')
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<KnowledgeSource | null>(null)
  const [adding, setAdding] = useState<Adding | null>(null)

  const all = sources ?? []
  const typed = all.map((s) => ({ source: s, type: entryType(s, learned) }))
  const count = (type: EntryType) => typed.filter((t) => t.type === type).length
  const words = query.trim().toLowerCase()
  const shown = typed
    .filter((t) => filter === 'all' || t.type === filter)
    .filter((t) => !words || [t.source.title, t.source.url, t.source.fileName].join(' ').toLowerCase().includes(words))
    .map((t) => t.source)
  const filters = FILTERS.filter((f) => f.id === 'all' || count(f.id) > 0)
  const pick = (f: Filter) => setFilter(filter === f ? 'all' : f)

  return (
    <div className="flex flex-col gap-8 px-4 pt-4 pb-12 md:px-6">
      <Sources
        counts={{ written: count('written'), learned: count('learned'), files: count('files') }}
        filter={filter}
        onFilter={pick}
      />
      <CustomersAsk />
      <section aria-label="Entries" className="flex flex-col gap-2.5">
        {isPending ? (
          <Skeleton className="h-32 rounded-[10px]" />
        ) : all.length ? (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <nav aria-label="Show" className="flex rounded-lg bg-muted p-0.5">
                {filters.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    aria-pressed={filter === f.id}
                    onClick={() => setFilter(f.id)}
                    className={cn(
                      'flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition-colors',
                      filter === f.id
                        ? 'bg-background text-foreground shadow-xs'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {f.label}
                    <span className="text-xs font-normal text-muted-foreground tabular-nums">
                      {f.id === 'all' ? all.length : count(f.id)}
                    </span>
                  </button>
                ))}
              </nav>
              <div className="relative ms-auto w-full sm:w-56">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  type="search"
                  aria-label="Search knowledge"
                  placeholder="Search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  className="h-8 ps-8 text-[13px]"
                />
              </div>
            </div>
            {shown.length ? (
              <KnowledgeList sources={shown} learned={learned} onEdit={setEditing} />
            ) : (
              <p className="py-6 text-center text-muted-foreground">Nothing matches. Try other words.</p>
            )}
          </>
        ) : (
          canEdit && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="me-1 text-muted-foreground">Start with</span>
              {STARTERS.map((s) => (
                <Button key={s.title} variant="outline" size="sm" onClick={() => setAdding({ mode: 'text', ...s })}>
                  <PenLine data-icon="inline-start" />
                  {s.title}
                </Button>
              ))}
            </div>
          )
        )}
      </section>
      <AddKnowledgeDialog adding={adding} onClose={() => setAdding(null)} />
      <EditKnowledgeDialog source={editing} onClose={() => setEditing(null)} />
    </div>
  )
}

/** One card per place the AI learns from; a card for the shop's entries filters the list below. */
function Sources({
  counts,
  filter,
  onFilter,
}: {
  counts: Record<EntryType, number>
  filter: Filter
  onFilter: (f: EntryType) => void
}) {
  const { data: knows } = useQuery(agentsKnowsQuery)
  const { data: settings } = useQuery(aiSettingsQuery)
  const { data: proposed = [] } = useQuery(learningsQuery('proposed'))
  const [basics, setBasics] = useState(false)
  const n = (v: number) => v.toLocaleString('en')
  const basicsDone = settings ? basicsFilled(settings) : null
  const toCheck = proposed.filter((l) => l.kind === 'knowledge').length
  const learned = [counts.learned ? `${n(counts.learned)} saved` : '', toCheck ? `${n(toCheck)} to check` : '']
    .filter(Boolean)
    .join(' · ')
  const card = (type: EntryType) => ({ pressed: filter === type, onClick: () => onFilter(type) })
  return (
    <section aria-labelledby="ai-reads" className="flex flex-col gap-2.5">
      <h2 id="ai-reads" className="font-medium text-foreground">
        What it reads
      </h2>
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(13rem,1fr))] gap-2 sm:gap-3">
        <SourceCard
          icon={Store}
          name="Shop basics"
          status={
            basicsDone && (
              <>
                <Ring value={basicsDone.filled / basicsDone.of} />
                {basicsDone.filled} of {basicsDone.of} filled
              </>
            )
          }
          onClick={() => setBasics(true)}
        />
        <SourceCard
          icon={Package}
          name="Products"
          status={knows && (knows.products.forSale ? `${n(knows.products.forSale)} for sale` : 'None for sale yet')}
          to="/products"
        />
        <SourceCard
          icon={FileText}
          name="Your notes & pages"
          status={counts.written ? `${n(counts.written)} written` : 'Nothing yet'}
          {...card('written')}
        />
        <SourceCard
          icon={GraduationCap}
          name="Learned from chats"
          status={learned || 'Nothing yet'}
          {...card('learned')}
        />
        <SourceCard
          icon={BookUser}
          name="Customer memory"
          status={knows && (knows.remembered ? `${n(knows.remembered)} customers remembered` : 'No one yet')}
          to="/customers"
        />
        {counts.files > 0 && (
          <SourceCard icon={Globe} name="Files & website" status={`${n(counts.files)} added`} {...card('files')} />
        )}
      </ul>
      <ShopBasicsDialog open={basics} onOpenChange={setBasics} />
    </section>
  )
}

/** A source as a card, the same shape as the agent and skill cards: it filters the entries, opens an editor or a page. */
function SourceCard({
  icon: Icon,
  name,
  status,
  pressed,
  onClick,
  to,
}: {
  icon: LucideIcon
  name: string
  status: ReactNode
  pressed?: boolean
  onClick?: () => void
  to?: '/products' | '/customers'
}) {
  // A row on a phone (icon beside name and status), a card from there up (status under a rule, at the bottom).
  const className = cn(
    'grid h-full w-full grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-0.5 rounded-[10px] border p-3 text-start transition-colors hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none sm:grid-rows-[auto_1fr] sm:gap-y-3 sm:p-3.5',
    pressed && 'border-foreground/25 bg-accent/50',
  )
  const body = (
    <>
      <span className="row-span-2 flex size-9 shrink-0 items-center justify-center rounded-[10px] border bg-background text-muted-foreground sm:row-span-1 sm:size-10">
        <Icon className="size-4.5" />
      </span>
      <span className="truncate font-medium text-foreground">{name}</span>
      <span className="flex min-h-5 items-center gap-1.5 self-end text-xs text-muted-foreground tabular-nums sm:col-span-2 sm:border-t sm:pt-2.5">
        {status ?? <Skeleton className="h-3 w-20" />}
      </span>
    </>
  )
  return (
    <li>
      {to ? (
        <Link to={to} className={className}>
          {body}
        </Link>
      ) : (
        <button type="button" aria-pressed={pressed} onClick={onClick} className={className}>
          {body}
        </button>
      )}
    </li>
  )
}

/** How much is filled in, as a small ring: ink while there's more to do, green once it's all there. */
function Ring({ value }: { value: number }) {
  const r = 6
  const length = 2 * Math.PI * r
  const done = Math.min(1, Math.max(0, value))
  return (
    <svg viewBox="0 0 16 16" aria-hidden className="size-3.5 shrink-0 -rotate-90">
      <circle cx="8" cy="8" r={r} fill="none" strokeWidth="2.5" className="stroke-muted" />
      <circle
        cx="8"
        cy="8"
        r={r}
        fill="none"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeDasharray={length}
        strokeDashoffset={length * (1 - done)}
        className={done >= 1 ? 'stroke-success' : 'stroke-foreground'}
      />
    </svg>
  )
}

/**
 * How often the AI could answer in the last 30 days, with the questions it couldn't waiting on Review, and the topics
 * customers ask about most. Hidden until there's anything to say.
 */
function CustomersAsk() {
  const { data } = useQuery(agentsKnowsQuery)
  if (!data) return null
  const line = answered(data.questions)
  const { open } = data.questions
  if (!line && !open && !data.topics.length) return null
  return (
    <section aria-labelledby="customers-ask" className="flex flex-col gap-2.5">
      <h2 id="customers-ask" className="font-medium text-foreground">
        What customers ask <span className="text-xs font-normal text-muted-foreground">· 30 days</span>
      </h2>
      {(line || open > 0) && (
        <p className="flex flex-wrap items-center gap-x-1.5 text-foreground">
          {line}
          {open > 0 && (
            <>
              {line && (
                <span aria-hidden className="text-muted-foreground">
                  ·
                </span>
              )}
              <Link to="/review" className="inline-flex items-center gap-1 font-medium text-primary hover:underline">
                {open.toLocaleString('en')} it couldn’t answer
                <ArrowRight className="size-3.5" />
              </Link>
            </>
          )}
        </p>
      )}
      {data.topics.length > 0 && (
        <ul aria-label="Top topics" className="flex flex-wrap gap-1.5">
          {data.topics.map((t) => (
            <li key={t.title} className="flex items-center gap-1.5 rounded-md border px-2 py-0.5">
              <span className="text-foreground">{t.title}</span>
              <span className="text-xs text-muted-foreground tabular-nums">{Math.round(t.share * 100)}%</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function answered({ asked, missed, open }: AgentsKnows['questions']) {
  if (!asked && !open) return null
  if (!missed && !open) return 'Answers every question so far'
  if (!asked) return null
  return `Answers ${(asked - missed).toLocaleString('en')} of ${asked.toLocaleString('en')} questions`
}
