import {
  LIBRARY_SECTIONS,
  type LibraryAdded,
  type LibraryItem,
  type LibraryKind,
  type LibrarySection,
  type TestChatRunSummary,
} from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { Check, ChevronRight, FileUp, PenLine, Search } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { toast } from 'sonner'
import { IconTile } from '@/components/agents/agent-avatar'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { useAbility } from '@/hooks/use-ability'
import { addFromLibrary, agentsOverviewQuery, agentsQuery, libraryQuery, runAgentTests } from '@/lib/api'
import { cn } from '@/lib/utils'

const KIND: Record<LibraryKind, string> = { agent: 'Agent', skill: 'Skill', routine: 'Routine' }

/**
 * The Library: ready-made agents, skills and routines, grouped by what they help with (BIK's agent catalogue, self-
 * serve). Open one to see its steps, what it uses and needs, then add it; an agent arrives as a draft and its tests
 * run on the shop straight away.
 */
export function LibraryTab() {
  const { data: items, isPending } = useQuery(libraryQuery)
  const [section, setSection] = useState<LibrarySection | 'all'>('all')
  const [search, setSearch] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  if (isPending || !items) return <Skeleton className="mx-4 mt-5 h-72 rounded-xl md:mx-6" />

  const words = search.trim().toLowerCase()
  const found = items.filter((i) => !words || `${i.name} ${i.does} ${i.example}`.toLowerCase().includes(words))
  const shown = found.filter((i) => section === 'all' || i.section === section)
  const groups = LIBRARY_SECTIONS.map((s) => ({ ...s, items: shown.filter((i) => i.section === s.id) })).filter(
    (g) => g.items.length,
  )
  const openItem = items.find((i) => i.key === open)
  const tabs = [
    { id: 'all' as const, label: 'All', count: found.length },
    ...LIBRARY_SECTIONS.map((s) => ({ ...s, count: found.filter((i) => i.section === s.id).length })),
  ]

  return (
    <div className="flex flex-col gap-5 px-4 pt-5 pb-12 md:px-6">
      <div className="grid gap-3 sm:grid-cols-2">
        <Link
          to="/agents/new/rules"
          className="flex items-center gap-3 rounded-[10px] border px-4 py-3 transition-colors hover:bg-accent/60"
        >
          <IconTile icon="book" size="lg" />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="font-medium text-foreground">Bring your rules</span>
            <span className="truncate text-muted-foreground">Paste or upload your policy. It becomes an agent.</span>
          </span>
          <FileUp className="size-4 text-muted-foreground" />
        </Link>
        <Link
          to="/agents/new"
          className="flex items-center gap-3 rounded-[10px] border px-4 py-3 transition-colors hover:bg-accent/60"
        >
          <IconTile icon="bot" size="lg" />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="font-medium text-foreground">Make your own</span>
            <span className="truncate text-muted-foreground">Say what it should do and how you’ll know it worked.</span>
          </span>
          <PenLine className="size-4 text-muted-foreground" />
        </Link>
      </div>

      <div className="flex flex-col gap-3 border-b md:flex-row md:items-end md:justify-between">
        <nav aria-label="Library sections" className="no-scrollbar -mb-px flex gap-5 overflow-x-auto">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              aria-pressed={section === t.id}
              onClick={() => setSection(t.id)}
              className={cn(
                'flex shrink-0 items-center gap-1.5 border-b-2 pb-2.5 font-medium whitespace-nowrap transition-colors',
                section === t.id
                  ? 'border-foreground text-foreground'
                  : 'border-transparent text-muted-foreground hover:text-foreground',
              )}
            >
              {t.label}
              <span className="text-xs font-normal text-muted-foreground tabular-nums">{t.count}</span>
            </button>
          ))}
        </nav>
        <div className="relative mb-2.5 md:w-60">
          <Search className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label="Search the Library"
            placeholder={`Search ${items.length}`}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-8 ps-8"
          />
        </div>
      </div>

      {groups.length === 0 && (
        <p className="py-10 text-center text-muted-foreground">Nothing matches. Try other words.</p>
      )}
      {groups.map((g) => (
        <section key={g.id} aria-labelledby={`library-${g.id}`} className="flex flex-col gap-2.5">
          <h2 id={`library-${g.id}`} className="flex items-baseline gap-1.5 font-medium text-foreground">
            {g.label}
            <span className="text-xs font-normal text-muted-foreground tabular-nums">{g.items.length}</span>
          </h2>
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {g.items.map((item) => (
              <LibraryCard key={item.key} item={item} onOpen={() => setOpen(item.key)} />
            ))}
          </ul>
        </section>
      ))}

      <Sheet open={!!openItem} onOpenChange={(next) => !next && setOpen(null)}>
        <SheetContent showCloseButton={false} className="flex w-full flex-col gap-0 p-0 text-[13px] sm:max-w-md">
          {openItem && <LibrarySheet key={openItem.key} item={openItem} onClose={() => setOpen(null)} />}
        </SheetContent>
      </Sheet>
    </div>
  )
}

/** Where an entry stands for this shop, in one quiet line. */
function Standing({ item }: { item: LibraryItem }) {
  const missing = item.needs.filter((n) => !n.met)
  if (item.added)
    return (
      <span className="flex items-center gap-1.5 text-success">
        <Check className="size-3.5" />
        Added
      </span>
    )
  if (missing.length)
    return (
      <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
        <span className="size-1.5 shrink-0 rounded-full bg-warning" />
        <span className="truncate">Needs {missing[0]?.label.toLowerCase()}</span>
      </span>
    )
  if (item.usualIn) return <span className="truncate text-muted-foreground">Usual in {item.usualIn}</span>
  return null
}

function LibraryCard({ item, onOpen }: { item: LibraryItem; onOpen: () => void }) {
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        aria-label={item.name}
        className="flex h-full w-full flex-col gap-2.5 rounded-[10px] border p-4 text-start transition-colors hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <span className="flex items-center gap-2.5">
          <IconTile icon={item.icon} />
          <span className="min-w-0 flex-1 truncate font-medium text-foreground">{item.name}</span>
          <span className="font-mono text-[10.5px] tracking-[0.04em] text-muted-foreground uppercase">
            {KIND[item.kind]}
          </span>
        </span>
        <span className="line-clamp-2 text-muted-foreground">{item.does}</span>
        <span className="truncate border-s-2 ps-2.5 text-muted-foreground">{item.example}</span>
        <span className="mt-auto flex items-center gap-3 border-t pt-2.5 text-xs">
          <span className="min-w-0 flex-1">
            <Standing item={item} />
          </span>
          {item.tests > 0 && (
            <span className="shrink-0 text-muted-foreground tabular-nums">
              {item.tests} {item.tests === 1 ? 'test' : 'tests'}
            </span>
          )}
          <span className="flex shrink-0 items-center text-foreground">
            {item.added ? 'Open' : 'Add'}
            <ChevronRight className="size-3.5" />
          </span>
        </span>
      </button>
    </li>
  )
}

/** An entry in full: its steps, what it uses and needs, its tests, and adding it. */
function LibrarySheet({ item, onClose }: { item: LibraryItem; onClose: () => void }) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const canEdit = useAbility().can('update', 'Workspace')
  const [added, setAdded] = useState<LibraryAdded | null>(
    item.added ? { kind: item.kind, id: item.added.id, tests: 0 } : null,
  )
  const refresh = () =>
    Promise.all(
      [libraryQuery, agentsQuery, agentsOverviewQuery].map((q) =>
        queryClient.invalidateQueries({ queryKey: q.queryKey }),
      ),
    )
  // An agent's tests run on the shop straight after it is added; it can go live once they pass.
  const test = useMutation({
    mutationFn: (agentKey: string) => runAgentTests(agentKey),
    onSettled: () => {
      void refresh()
      void queryClient.invalidateQueries({ queryKey: ['learning', 'tests'] })
    },
  })
  const add = useMutation({
    mutationFn: () => addFromLibrary(item.key),
    onSuccess: (result) => {
      setAdded(result)
      void refresh()
      if (result.kind === 'agent' && result.tests > 0) test.mutate(result.id)
    },
    onError: (err) => toast.error(err.message),
  })
  const openAdded = () => {
    if (!added) return
    onClose()
    if (added.kind === 'agent') void navigate({ to: '/agents/$agentId', params: { agentId: added.id } })
    else if (added.kind === 'skill') void navigate({ to: '/agents', search: { tab: 'skills', skill: added.id } })
    else void navigate({ to: '/routines/$routineId', params: { routineId: added.id } })
  }
  const missing = item.needs.filter((n) => !n.met)
  const startsAs = { agent: 'Starts as a draft.', skill: 'Starts on, for the Sales agent.', routine: 'Starts on.' }

  return (
    <>
      <SheetHeader className="flex-row items-start gap-3 border-b p-5">
        <IconTile icon={item.icon} size="xl" />
        <div className="flex min-w-0 flex-col gap-1">
          <SheetTitle className="text-[15px]">{item.name}</SheetTitle>
          <SheetDescription>{item.does}</SheetDescription>
        </div>
      </SheetHeader>

      <div className="flex flex-1 flex-col gap-6 overflow-y-auto p-5">
        {item.did && item.reply && (
          <Part title="For example">
            <div className="flex flex-col gap-1.5 rounded-[10px] border p-3">
              <span className="max-w-[85%] self-end rounded-2xl rounded-br-sm bg-foreground px-3 py-1.5 text-background">
                {item.example.replace(/^“|”$/g, '')}
              </span>
              <span className="ps-1 font-mono text-[11px] text-faint-foreground">{item.did}</span>
              <span className="max-w-[85%] rounded-2xl rounded-bl-sm bg-muted px-3 py-1.5 text-foreground">
                {item.reply}
              </span>
            </div>
          </Part>
        )}
        <Part title="What it does">
          <ol className="flex flex-col gap-2">
            {item.steps.map((step, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: steps are fixed text in a fixed order
              <li key={i} className="flex gap-3">
                <span className="w-3 shrink-0 text-end text-muted-foreground tabular-nums">{i + 1}</span>
                <span className="text-foreground">{step}</span>
              </li>
            ))}
          </ol>
        </Part>

        {item.handOver.length > 0 && (
          <Part title="Hands to you when">
            <ul className="flex flex-col gap-2">
              {item.handOver.map((reason) => (
                <li key={reason} className="flex gap-3">
                  <span className="mt-[7px] size-1.5 shrink-0 rounded-full bg-warning" />
                  <span className="text-foreground">{reason}</span>
                </li>
              ))}
            </ul>
          </Part>
        )}

        {(item.uses.length > 0 || item.needs.length > 0) && (
          <Part title="It will use">
            <ul className="divide-y rounded-[10px] border">
              {item.uses.map((u) => (
                <Row key={u.label} label={u.label} value={u.changes ? 'Makes changes' : 'Looks only'} />
              ))}
              {item.kind === 'agent' && <Row label="Refunds and money" value="Always asks you" />}
              {item.needs.map((n) => (
                <Row
                  key={n.need}
                  label={n.label}
                  value={
                    n.met ? (
                      <span className="text-success">Ready</span>
                    ) : (
                      <a href={n.link} className="font-medium text-foreground underline-offset-2 hover:underline">
                        Set up
                      </a>
                    )
                  }
                />
              ))}
            </ul>
          </Part>
        )}

        {item.tests > 0 && (
          <Part title="Its tests">
            <Tests
              count={added?.tests || item.tests}
              running={test.isPending}
              result={test.data}
              failed={test.isError}
              kind={item.kind}
              added={!!added && !item.added}
            />
          </Part>
        )}
      </div>

      <SheetFooter className="flex-row items-center gap-2 border-t p-4">
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
          {added ? null : missing.length ? `Needs ${missing[0]?.label.toLowerCase()} to work.` : startsAs[item.kind]}
        </span>
        <Button size="sm" variant="ghost" onClick={onClose}>
          Close
        </Button>
        {added ? (
          <Button size="sm" onClick={openAdded} disabled={test.isPending}>
            Open
          </Button>
        ) : (
          <Button size="sm" onClick={() => add.mutate()} disabled={!canEdit || add.isPending}>
            {add.isPending && <Spinner data-icon="inline-start" />}
            Add
          </Button>
        )}
      </SheetFooter>
    </>
  )
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2.5">
      <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
      {children}
    </section>
  )
}

function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <li className="flex items-center justify-between gap-3 px-3 py-2.5">
      <span className="text-foreground">{label}</span>
      <span className="shrink-0 text-muted-foreground">{value}</span>
    </li>
  )
}

/** Its tests as squares: grey before they run, pulsing while they run on the shop, then green or red. */
function Tests({
  count,
  running,
  result,
  failed,
  kind,
  added,
}: {
  count: number
  running: boolean
  result: TestChatRunSummary | undefined
  failed: boolean
  kind: LibraryKind
  added: boolean
}) {
  const total = result?.total ?? count
  const passed = result?.passed ?? 0
  return (
    <div className="flex flex-col gap-2">
      <div
        className="flex items-center gap-1"
        role="img"
        aria-label={result ? `${passed} of ${total} passed` : `${total} tests`}
      >
        {Array.from({ length: total }, (_, i) => {
          const r = result?.results[i]
          return (
            <span
              // biome-ignore lint/suspicious/noArrayIndexKey: one square per test, in order
              key={i}
              className={cn(
                'size-3 rounded-[3px]',
                r ? (r.passed ? 'bg-success' : 'bg-destructive') : 'bg-muted ring-1 ring-border ring-inset',
                running && 'animate-pulse',
              )}
            />
          )
        })}
        {result && (
          <span className="ms-auto text-xs text-muted-foreground tabular-nums">
            {passed} of {total}
          </span>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        {running
          ? 'Testing on your shop…'
          : failed
            ? 'Couldn’t run the tests. Run them from its page.'
            : result
              ? passed === total
                ? 'All passed. It can go live.'
                : 'Fix what failed before it goes live.'
              : added
                ? kind === 'agent'
                  ? 'Added. Its tests run from its page.'
                  : 'Added. They run with the Sales agent’s tests.'
                : kind === 'agent'
                  ? 'They run on your shop when you add it. It goes live once they pass.'
                  : 'They run with the Sales agent’s tests.'}
      </p>
    </div>
  )
}
