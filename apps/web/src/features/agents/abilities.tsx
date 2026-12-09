import { type Ability, LIBRARY_SECTIONS, pct } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { toast } from 'sonner'
import { IconTile } from '@/components/agents/agent-avatar'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { useAbility } from '@/hooks/use-ability'
import {
  abilitiesQuery,
  agentsOverviewQuery,
  agentsQuery,
  libraryQuery,
  playbooksQuery,
  switchAbility,
  testChatsQuery,
} from '@/lib/api'
import { cn } from '@/lib/utils'

const SECTIONS = [
  ...LIBRARY_SECTIONS.filter((s) => s.id !== 'marketing' && s.id !== 'back-office'),
  { id: 'own' as const, label: 'Your own' },
]

/** The card's one quiet line: how it's doing when on, else why it's off. */
function standing(a: Ability, error: string | undefined) {
  if (error) return { text: error, tone: 'warn' as const }
  const need = a.needs[0]
  if (need) return { text: `Needs ${need.label.charAt(0).toLowerCase()}${need.label.slice(1)}`, tone: 'warn' as const }
  if (!a.on && a.trying)
    return { text: `A draft · trying with ${a.trying} customer${a.trying === 1 ? '' : 's'}`, tone: 'off' as const }
  if (!a.on) return { text: a.ref && a.kind === 'agent' ? 'A draft' : 'Off', tone: 'off' as const }
  const parts = [`${a.chats ?? 0} chats this week`]
  if (a.right) parts.push(`${pct(a.right.right, a.right.checked)}% right`)
  else if (a.tests.total) parts.push(`tests ${a.tests.passed} of ${a.tests.total}`)
  return { text: parts.join(' · '), tone: 'on' as const }
}

/**
 * What the shop assistant can do, as one grid (Manifest's agents): the ones on, with how each is doing, then the rest.
 * A switch turns one on; it may run its tests first and stays off, saying why, unless they pass. Opening one shows
 * an example chat, its steps and what it uses. Whether it runs as a skill or as its own agent stays out of sight.
 */
export function Abilities() {
  const { data: abilities, isPending } = useQuery(abilitiesQuery)
  const [section, setSection] = useState<(typeof SECTIONS)[number]['id'] | 'all'>('all')
  const [open, setOpen] = useState<string | null>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const flip = useSwitch((key, error) => setErrors((e) => ({ ...e, [key]: error })))
  if (isPending || !abilities) return <Skeleton className="mx-4 mt-4 h-56 rounded-xl md:mx-6" />

  const inSection = abilities.filter((a) => section === 'all' || a.section === section)
  const on = inSection.filter((a) => a.on)
  const off = inSection.filter((a) => !a.on)
  const sections = SECTIONS.filter((s) => abilities.some((a) => a.section === s.id))
  const opened = abilities.find((a) => a.key === open)
  const card = (a: Ability) => (
    <AbilityCard
      key={a.key}
      ability={a}
      error={errors[a.key]}
      busy={flip.isPending && flip.variables?.key === a.key}
      onOpen={() => setOpen(a.key)}
      onSwitch={(next) => {
        setErrors(({ [a.key]: _, ...rest }) => rest)
        flip.mutate({ key: a.key, on: next })
      }}
    />
  )
  return (
    <section aria-label="Abilities" className="flex flex-col gap-3 px-4 pt-5 md:px-6">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-medium text-foreground">
          Abilities{' '}
          <span className="text-xs font-normal text-muted-foreground tabular-nums">
            {abilities.filter((a) => a.on).length} on
          </span>
        </h2>
        <nav aria-label="Ability sections" className="ms-auto flex gap-1 text-[13px]">
          {[{ id: 'all' as const, label: 'All' }, ...sections].map((s) => (
            <button
              key={s.id}
              type="button"
              aria-pressed={section === s.id}
              onClick={() => setSection(s.id)}
              className={cn(
                'rounded-md px-2 py-0.5 transition-colors',
                section === s.id
                  ? 'bg-muted font-medium text-foreground'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {s.label}
            </button>
          ))}
        </nav>
      </div>
      {on.length > 0 ? (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{on.map(card)}</ul>
      ) : (
        <p className="rounded-[10px] border border-dashed px-4 py-6 text-center text-muted-foreground">
          None on here yet. Switch one on below.
        </p>
      )}
      {off.length > 0 && (
        <>
          <h3 className="pt-3 font-medium text-foreground">
            More abilities <span className="text-xs font-normal text-muted-foreground tabular-nums">{off.length}</span>
          </h3>
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{off.map(card)}</ul>
        </>
      )}
      <Sheet open={!!opened} onOpenChange={(next) => !next && setOpen(null)}>
        <SheetContent className="flex w-full flex-col gap-0 p-0 text-[13px] sm:max-w-md">
          {opened && (
            <AbilitySheet
              ability={opened}
              error={errors[opened.key]}
              busy={flip.isPending && flip.variables?.key === opened.key}
              onSwitch={(next) => {
                setErrors(({ [opened.key]: _, ...rest }) => rest)
                flip.mutate({ key: opened.key, on: next })
              }}
              onClose={() => setOpen(null)}
            />
          )}
        </SheetContent>
      </Sheet>
    </section>
  )
}

/** Switching one on or off, refreshing everything it touches; `onError` keeps why it stayed off. */
function useSwitch(onError: (key: string, error: string) => void) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ key, on }: { key: string; on: boolean }) => switchAbility(key, on),
    onSuccess: (result, { key }) => {
      if (result.error) onError(key, result.error)
    },
    onError: (err, { key }) => {
      onError(key, err.message)
      toast.error(err.message)
    },
    onSettled: () =>
      Promise.all(
        [abilitiesQuery, agentsQuery, agentsOverviewQuery, playbooksQuery, libraryQuery, testChatsQuery].map((q) =>
          queryClient.invalidateQueries({ queryKey: q.queryKey }),
        ),
      ),
  })
}

function AbilityCard({
  ability: a,
  error,
  busy,
  onOpen,
  onSwitch,
}: {
  ability: Ability
  error: string | undefined
  busy: boolean
  onOpen: () => void
  onSwitch: (on: boolean) => void
}) {
  const canEdit = useAbility().can('update', 'Workspace')
  const line = busy ? { text: a.on ? 'Turning off…' : 'Running its tests…', tone: 'on' as const } : standing(a, error)
  return (
    <li
      className={cn(
        'relative flex flex-col gap-1.5 rounded-[10px] border p-3.5 transition-colors hover:bg-accent/40',
        !a.on && 'bg-muted/40',
      )}
    >
      <div className="flex items-center gap-2.5">
        <IconTile icon={a.icon} />
        <button
          type="button"
          onClick={onOpen}
          className="min-w-0 flex-1 truncate text-start font-medium text-foreground after:absolute after:inset-0"
        >
          {a.name}
        </button>
        {busy ? (
          <Spinner />
        ) : (
          <Switch
            aria-label={`${a.name} on`}
            checked={a.on}
            disabled={!canEdit || (!a.on && a.needs.length > 0)}
            onCheckedChange={onSwitch}
            className="relative z-10"
          />
        )}
      </div>
      <span
        className={cn(
          'font-mono text-[11px]',
          line.tone === 'on' && 'text-ai',
          line.tone === 'off' && 'text-faint-foreground',
          line.tone === 'warn' && 'text-warning',
        )}
      >
        {line.text}
      </span>
      <span className="line-clamp-2 text-muted-foreground">{a.does}</span>
    </li>
  )
}

/** One ability opened: how it's doing, an example chat, its steps and what it uses, and its page. */
function AbilitySheet({
  ability: a,
  error,
  busy,
  onSwitch,
  onClose,
}: {
  ability: Ability
  error: string | undefined
  busy: boolean
  onSwitch: (on: boolean) => void
  onClose: () => void
}) {
  const canEdit = useAbility().can('update', 'Workspace')
  const navigate = useNavigate()
  const open = () => {
    if (!a.ref) return
    onClose()
    if (a.kind === 'skill') void navigate({ to: '/agents/skills/$skillId', params: { skillId: a.ref } })
    else void navigate({ to: '/agents/$agentId', params: { agentId: a.ref } })
  }
  const cells = [
    { label: 'Chats, 7 days', value: a.chats === null ? '–' : String(a.chats) },
    { label: 'Right answers', value: a.right ? `${pct(a.right.right, a.right.checked)}%` : '–' },
    { label: 'Tests', value: a.tests.total ? `${a.tests.passed} of ${a.tests.total}` : '–' },
  ]
  return (
    <>
      <SheetHeader className="flex-row items-start gap-3 border-b p-5 pe-12">
        <IconTile icon={a.icon} size="xl" />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <SheetTitle className="text-[15px]">{a.name}</SheetTitle>
          <SheetDescription>{a.does}</SheetDescription>
        </div>
        {busy ? (
          <Spinner />
        ) : (
          <Switch
            aria-label={`${a.name} on`}
            checked={a.on}
            disabled={!canEdit || (!a.on && a.needs.length > 0)}
            onCheckedChange={onSwitch}
          />
        )}
      </SheetHeader>
      <div className="flex flex-1 flex-col gap-5 overflow-y-auto p-5">
        {(error || a.needs.length > 0) && (
          <p className="rounded-lg bg-warning/10 px-3 py-2 text-warning">
            {error ?? (
              <>
                Needs {a.needs[0]?.label.toLowerCase()} first.{' '}
                <Link to={a.needs[0]?.link ?? '/'} className="underline">
                  Set it up
                </Link>
              </>
            )}
          </p>
        )}
        {a.ref && (
          <dl className="grid grid-cols-3 rounded-[10px] border">
            {cells.map((c, i) => (
              <div key={c.label} className={cn('flex flex-col gap-0.5 px-3 py-2.5', i > 0 && 'border-s')}>
                <dt className="text-xs text-muted-foreground">{c.label}</dt>
                <dd className="text-[15px] font-semibold text-foreground tabular-nums">{c.value}</dd>
              </div>
            ))}
          </dl>
        )}
        {a.example && a.did && a.reply && (
          <div className="flex flex-col gap-1.5 rounded-[10px] border p-3">
            <span className="max-w-[85%] self-end rounded-2xl rounded-br-sm bg-foreground px-3 py-1.5 text-background">
              {a.example.replace(/^“|”$/g, '')}
            </span>
            <span className="ps-1 font-mono text-[11px] text-faint-foreground">{a.did}</span>
            <span className="max-w-[85%] rounded-2xl rounded-bl-sm bg-muted px-3 py-1.5 text-foreground">
              {a.reply}
            </span>
          </div>
        )}
        {a.steps.length > 0 && (
          <section aria-label="What it does" className="flex flex-col gap-2">
            <h3 className="font-medium text-foreground">What it does</h3>
            <ol className="flex flex-col gap-1.5">
              {a.steps.map((step, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: steps are a fixed, ordered list
                <li key={i} className="flex gap-2 text-foreground">
                  <span className="w-4 shrink-0 text-end text-muted-foreground tabular-nums">{i + 1}.</span>
                  <span>{step}</span>
                </li>
              ))}
            </ol>
          </section>
        )}
        {a.key === 'library:product-finder' && (
          <Link to="/agents" search={{ tab: 'discovery' }} className="text-foreground underline underline-offset-2">
            See its searches
          </Link>
        )}
        {a.uses.length > 0 && (
          <section aria-label="What it uses" className="flex flex-col gap-1.5">
            <h3 className="font-medium text-foreground">What it uses</h3>
            {a.uses.map((u) => (
              <div key={u.label} className="flex items-center gap-2">
                <span className="text-foreground">{u.label}</span>
                {u.changes && (
                  <span className="rounded-[5px] bg-warning/10 px-1.5 text-[11px] font-medium text-warning">
                    Changes things
                  </span>
                )}
              </div>
            ))}
          </section>
        )}
      </div>
      <SheetFooter className="flex-row items-center gap-2 border-t px-5 py-3">
        <span className="me-auto text-xs text-muted-foreground">
          {a.ref ? 'Change how it works on its page.' : 'Switch it on to change it.'}
        </span>
        <Button disabled={!a.ref} onClick={open}>
          Open
        </Button>
      </SheetFooter>
    </>
  )
}
