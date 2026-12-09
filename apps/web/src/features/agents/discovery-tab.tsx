import { type DiscoverySearch, formatMoney } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { formatDistanceToNowStrict } from 'date-fns'
import { Check } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { toast } from 'sonner'
import { StepsEditor } from '@/components/agents/steps-editor'
import { type Stat, StatStrip } from '@/components/data/stat-strip'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useAbility } from '@/hooks/use-ability'
import {
  discoveryMissesQuery,
  discoverySearchesQuery,
  discoveryStatsQuery,
  pickingRulesQuery,
  savePickingRules,
} from '@/lib/api'
import { cn } from '@/lib/utils'

type View = 'searches' | 'rules' | 'not-found'

/**
 * Discovery (Manifest's): how the AI finds products for customers. Every product search with its must-haves, how
 * many products were left at each step, what it showed and why, and whether an order followed; the shop's picking
 * rules in plain words; and what customers wanted that nothing fit.
 */
export function DiscoveryTab() {
  const [view, setView] = useState<View>('searches')
  const { data: stats } = useQuery(discoveryStatsQuery)
  const { data: misses = [] } = useQuery(discoveryMissesQuery)
  const { data: rules } = useQuery(pickingRulesQuery)
  const strip: Stat[] = stats
    ? [
        { label: 'Product searches, 7 days', value: stats.searches, hint: `in ${stats.chats} chats` },
        {
          label: 'Found a fit',
          value: stats.searches ? `${Math.round((100 * stats.found) / stats.searches)}%` : '–',
          aside: stats.searches ? `${stats.found} of ${stats.searches}` : undefined,
          hint: stats.searches - stats.found ? `${stats.searches - stats.found} found nothing` : undefined,
        },
        {
          label: 'Ordered after',
          value: stats.ordered,
          aside: 'orders',
          hint: stats.ordered ? formatMoney(stats.orderedTotal, stats.currency) : undefined,
        },
        { label: 'Must-haves broken', value: 0, hint: 'Checked in every search' },
      ]
    : []
  const views: { id: View; label: string; count?: number }[] = [
    { id: 'searches', label: 'Searches' },
    { id: 'rules', label: 'Picking rules', count: rules?.rules.length },
    { id: 'not-found', label: 'Not found', count: misses.length },
  ]
  return (
    <div className="flex min-h-0 flex-col pb-12">
      {stats ? (
        <StatStrip stats={strip} className="mx-0 mt-0 rounded-none border-x-0 border-t-0 md:mx-0" />
      ) : (
        <Skeleton className="mx-4 my-3 h-20 rounded-[10px] md:mx-6" />
      )}
      <nav aria-label="Discovery" className="flex gap-1 px-4 pt-4 md:px-6">
        {views.map((v) => (
          <button
            key={v.id}
            type="button"
            aria-pressed={view === v.id}
            onClick={() => setView(v.id)}
            className={cn(
              'rounded-md px-2.5 py-1 font-medium transition-colors',
              view === v.id ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {v.label}
            {!!v.count && <span className="ms-1.5 text-xs font-normal text-muted-foreground">{v.count}</span>}
          </button>
        ))}
      </nav>
      {view === 'searches' && <Searches />}
      {view === 'rules' && <PickingRules />}
      {view === 'not-found' && <NotFound />}
    </div>
  )
}

function Searches() {
  const { data, isPending } = useQuery(discoverySearchesQuery)
  const [open, setOpen] = useState<string | null>(null)
  if (isPending || !data) return <Skeleton className="mx-4 mt-4 h-72 rounded-xl md:mx-6" />
  if (!data.items.length)
    return (
      <p className="px-4 py-10 text-center text-muted-foreground md:px-6">
        No product searches yet. They show here once customers ask for products.
      </p>
    )
  const selected = data.items.find((s) => s.id === open) ?? data.items[0]
  return (
    <div className="mt-4 grid border-y md:grid-cols-[340px_1fr]">
      <ul aria-label="Searches" className="max-h-[70vh] overflow-y-auto border-e max-md:border-e-0 max-md:border-b">
        {data.items.map((s) => (
          <li key={s.id}>
            <button
              type="button"
              onClick={() => setOpen(s.id)}
              aria-current={selected?.id === s.id ? 'true' : undefined}
              className={cn(
                'flex w-full flex-col gap-1 border-b px-4 py-3 text-start transition-colors hover:bg-accent/40',
                selected?.id === s.id && 'bg-muted/60 shadow-[inset_2px_0_0_var(--foreground)]',
              )}
            >
              <span className="truncate font-medium text-foreground">{titleOf(s)}</span>
              <span className="flex items-center gap-2 text-xs text-muted-foreground">
                <Outcome search={s} />
                <span className="truncate">
                  {s.chat?.customer ?? 'A customer'} · {formatDistanceToNowStrict(new Date(s.at), { addSuffix: true })}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {selected && <SearchDetail search={selected} />}
    </div>
  )
}

/** "Kurta for a wedding · up to 5,000 · M": what was asked, with the must-haves. */
const titleOf = (s: DiscoverySearch) =>
  [
    s.query,
    s.mustHaves.maxPrice ? `up to ${s.mustHaves.maxPrice.toLocaleString('en')}` : '',
    ...Object.values(s.mustHaves.options ?? {}),
  ]
    .filter(Boolean)
    .join(' · ')

function Outcome({ search: s }: { search: DiscoverySearch }) {
  if (s.order)
    return (
      <span className="shrink-0 rounded-[5px] bg-success/10 px-1.5 font-medium text-success">
        Ordered {formatMoney(s.order.total, s.order.currency)}
      </span>
    )
  if (!s.funnel.shown)
    return (
      <span className="shrink-0 rounded-[5px] bg-warning/12 px-1.5 font-medium text-warning-foreground">
        Nothing fits
      </span>
    )
  return <span className="shrink-0 rounded-[5px] bg-muted px-1.5">{s.funnel.shown} shown</span>
}

/** One search step by step, as in the mockup: must-haves, the funnel, what it showed and why, and the outcome. */
function SearchDetail({ search: s }: { search: DiscoverySearch }) {
  const must = s.mustHaves
  const rows: { tag: string; value: string; must: boolean }[] = [
    ...(must.maxPrice !== undefined
      ? [{ tag: 'Price', value: `up to ${must.maxPrice.toLocaleString('en')}`, must: true }]
      : []),
    ...(must.minPrice !== undefined
      ? [{ tag: 'Price', value: `from ${must.minPrice.toLocaleString('en')}`, must: true }]
      : []),
    ...Object.entries(must.options ?? {}).map(([k, v]) => ({ tag: k, value: v, must: true })),
    ...(must.category ? [{ tag: 'Kind', value: must.category, must: true }] : []),
    {
      tag: 'Stock',
      value: must.inStock === false ? 'Can wait or pre-order' : 'In stock',
      must: must.inStock !== false,
    },
    { tag: 'Wants', value: s.query, must: false },
  ]
  const f = s.funnel
  const width = (n: number) => `${Math.max(f.active ? (100 * n) / f.active : 0, n ? 1.5 : 0)}%`
  return (
    <div className="flex min-w-0 flex-col gap-6 overflow-y-auto px-4 py-5 md:max-h-[70vh] md:px-6">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="font-semibold text-foreground">“{s.query}”</h2>
        <span className="text-xs text-muted-foreground">
          {s.chat?.customer ?? 'A customer'}
          {s.chat?.channel && ` · ${s.chat.channel}`} · {formatDistanceToNowStrict(new Date(s.at), { addSuffix: true })}
        </span>
        {s.chat && (
          <Link
            to="/inbox/$conversationId"
            params={{ conversationId: s.chat.id }}
            className="ms-auto text-xs hover:underline"
          >
            Open chat →
          </Link>
        )}
      </div>

      <Step n="01" title="Must-haves" note="never broken · nothing outside them is shown">
        <ul className="divide-y rounded-[10px] border">
          {rows.map((r) => (
            <li key={`${r.tag}-${r.value}`} className="flex items-center gap-3 px-3 py-2">
              <span
                className={cn(
                  'w-20 shrink-0 rounded-[4px] px-1.5 text-center font-mono text-[10px] tracking-[0.04em] uppercase',
                  r.must ? 'bg-foreground text-background' : 'bg-muted text-muted-foreground',
                )}
              >
                {r.must ? r.tag : 'Prefers'}
              </span>
              <span className="text-foreground">{r.value}</span>
            </li>
          ))}
        </ul>
      </Step>

      <Step n="02" title="Search" note="by words and meaning, then the must-haves">
        <section aria-label="Funnel" className="flex flex-col gap-2 rounded-[10px] border p-3.5">
          {[
            { label: 'Active products', n: f.active },
            { label: 'Match what they asked', n: f.matched },
            { label: 'Fit every must-have', n: f.fit },
            { label: 'Shown', n: f.shown, strong: true },
          ].map((row) => (
            <div key={row.label} className="grid grid-cols-[170px_1fr_48px] items-center gap-3">
              <span className="text-foreground">{row.label}</span>
              <span className="h-2.5 rounded-[3px] bg-muted">
                <span
                  className={cn('block h-full rounded-[3px]', row.strong ? 'bg-foreground' : 'bg-muted-foreground/40')}
                  style={{ width: width(row.n) }}
                />
              </span>
              <span className="text-end font-medium text-foreground tabular-nums">{row.n.toLocaleString('en')}</span>
            </div>
          ))}
          {s.missed && <p className="text-xs text-muted-foreground">{s.missed}</p>}
        </section>
      </Step>

      <Step n="03" title="Shown" note="a reason for each">
        {s.shown.length ? (
          <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
            {s.shown.map((p, i) => (
              <div key={p.id} className="flex gap-3 rounded-[10px] border p-2.5">
                {p.image ? (
                  <img src={p.image} alt="" className="size-14 shrink-0 rounded-md bg-muted object-cover" />
                ) : (
                  <span className="size-14 shrink-0 rounded-md bg-muted" />
                )}
                <span className="flex min-w-0 flex-col">
                  <span className="truncate font-medium text-foreground">
                    #{i + 1} {p.name}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {p.price !== null ? formatMoney(p.price, p.currency) : ''}
                  </span>
                  {p.why && <span className="text-xs text-foreground">{p.why}</span>}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-muted-foreground">Nothing fit, so nothing was shown.</p>
        )}
      </Step>

      {s.order && (
        <p className="flex items-center gap-2 rounded-[10px] bg-success/10 px-3 py-2.5 font-medium text-success">
          <Check className="size-4" />
          Ordered {formatMoney(s.order.total, s.order.currency)} · order #{s.order.number}
        </p>
      )}
    </div>
  )
}

function Step({ n, title, note, children }: { n: string; title: string; note?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="flex items-baseline gap-2.5">
        <span className="font-mono text-[11px] text-muted-foreground">{n}</span>
        <span className="font-semibold text-foreground">{title}</span>
        {note && <span className="text-xs text-muted-foreground">{note}</span>}
      </h3>
      {children}
    </section>
  )
}

/** The shop's picking rules: plain lines the AI follows when choosing what to show, after the must-haves. */
function PickingRules() {
  const queryClient = useQueryClient()
  const canEdit = useAbility().can('update', 'Workspace')
  const { data } = useQuery(pickingRulesQuery)
  const [draft, setDraft] = useState<string[] | null>(null)
  const save = useMutation({
    mutationFn: (rules: string[]) => savePickingRules(rules),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: pickingRulesQuery.queryKey })
      setDraft(null)
      toast.success('Saved. The AI uses them from the next search.')
    },
    onError: (err) => toast.error(err.message),
  })
  if (!data) return <Skeleton className="mx-4 mt-4 h-40 rounded-xl md:mx-6" />
  const rules = draft ?? data.rules
  const dirty = draft !== null && draft.join('\n') !== data.rules.join('\n')
  return (
    <div className="flex max-w-2xl flex-col gap-3 px-4 pt-4 md:px-6">
      <p className="text-muted-foreground">In your words. The AI follows them after the customer’s must-haves.</p>
      <StepsEditor
        label="Rule"
        numbered={false}
        addLabel="Add a rule"
        value={rules}
        onChange={setDraft}
        disabled={!canEdit}
        placeholder="Show new arrivals first when they fit."
      />
      {canEdit && (
        <div className="flex justify-end gap-2">
          <Button variant="ghost" disabled={!dirty || save.isPending} onClick={() => setDraft(null)}>
            Discard
          </Button>
          <Button disabled={!dirty || save.isPending} onClick={() => save.mutate(rules)}>
            Save
          </Button>
        </div>
      )}
    </div>
  )
}

/** What customers asked for that nothing fit, most asked first, with why. */
function NotFound() {
  const { data } = useQuery(discoveryMissesQuery)
  if (!data) return <Skeleton className="mx-4 mt-4 h-40 rounded-xl md:mx-6" />
  if (!data.length)
    return (
      <p className="px-4 py-10 text-center text-muted-foreground md:px-6">Everything customers asked for was found.</p>
    )
  return (
    <ul className="mx-4 mt-4 max-w-3xl divide-y rounded-[10px] border md:mx-6">
      {data.map((m) => (
        <li key={m.query} className="flex items-center gap-3 px-3.5 py-2.5">
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate font-medium text-foreground">{m.query}</span>
            {m.why && <span className="truncate text-xs text-muted-foreground">{m.why}</span>}
          </span>
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
            {m.times} {m.times === 1 ? 'time' : 'times'}
          </span>
        </li>
      ))}
    </ul>
  )
}
