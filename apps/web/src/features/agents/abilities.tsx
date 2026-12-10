import { type Ability, LIBRARY_SECTIONS, pct } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { Plus } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { toast } from 'sonner'
import { IconTile } from '@/components/agents/agent-avatar'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button, buttonVariants } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { useAbility } from '@/hooks/use-ability'
import {
  abilitiesQuery,
  agentsOverviewQuery,
  agentsQuery,
  deleteAgent,
  deletePlaybook,
  libraryQuery,
  playbooksQuery,
  switchAbility,
  testChatsQuery,
} from '@/lib/api'
import { ownerText } from '@/lib/owner-text'
import { cn } from '@/lib/utils'

const SECTIONS = LIBRARY_SECTIONS.filter((s) => s.id !== 'marketing' && s.id !== 'back-office')

/** The card's quiet status: why it can't be added, what's happening, or how it's doing once added. */
function statusOf(a: Ability, error: string | undefined, busy: boolean) {
  if (busy) return { text: a.ref ? 'Removing…' : a.kind === 'agent' ? 'Running its tests…' : 'Adding…', tone: 'on' }
  if (error) return { text: error, tone: 'warn' }
  const need = a.needs[0]
  if (need && !a.ref) return { text: `Needs ${need.label.charAt(0).toLowerCase()}${need.label.slice(1)}`, tone: 'warn' }
  if (!a.ref) return null
  if (!a.on) return { text: a.kind === 'agent' ? 'Added · a draft' : 'Added · off', tone: 'added' }
  const parts = ['Added', `${a.chats ?? 0} chats this week`]
  if (a.right) parts.push(`${pct(a.right.right, a.right.checked)}% right`)
  return { text: parts.join(' · '), tone: 'added' }
}

/**
 * Prebuilt agents or skills, like an app store: every one the library has, as cards with Add, or Remove once it's in
 * the shop. Adding an agent runs its tests first, and it stays a draft, saying why, unless they pass. Opening one
 * shows an example chat, its steps and what it uses.
 */
export function Prebuilt({ kind }: { kind: Ability['kind'] }) {
  const { data: abilities, isPending } = useQuery(abilitiesQuery)
  const [section, setSection] = useState<(typeof SECTIONS)[number]['id'] | 'all'>('all')
  const [open, setOpen] = useState<string | null>(null)
  const [removing, setRemoving] = useState<Ability | null>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const flip = useSwitch((key, error) => setErrors((e) => ({ ...e, [key]: error })))
  const remove = useRemove()
  if (isPending || !abilities) return <Skeleton className="h-56 rounded-[10px]" />

  const all = abilities.filter((a) => a.kind === kind && a.key.startsWith('library:'))
  const shown = all.filter((a) => section === 'all' || a.section === section)
  const sections = SECTIONS.filter((s) => all.some((a) => a.section === s.id))
  const opened = abilities.find((a) => a.key === open)
  const busy = (a: Ability) =>
    (flip.isPending && flip.variables?.key === a.key) || (remove.isPending && remove.variables?.key === a.key)
  const add = (a: Ability) => {
    setErrors(({ [a.key]: _, ...rest }) => rest)
    flip.mutate(
      { key: a.key, on: true },
      {
        onSuccess: (r) => {
          if (r.on)
            toast.success(kind === 'agent' ? `${a.name} added to your agents` : `${a.name} added to your skills`)
        },
      },
    )
  }
  const button = (a: Ability) => (
    <AddButton ability={a} busy={busy(a)} onAdd={() => add(a)} onRemove={() => setRemoving(a)} />
  )
  return (
    <section aria-label={kind === 'agent' ? 'Prebuilt agents' : 'Prebuilt skills'} className="flex flex-col gap-3">
      {sections.length > 1 && (
        <nav aria-label={`Kinds of prebuilt ${kind}s`} className="flex flex-wrap gap-1">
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
      )}
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
        {shown.map((a) => (
          <AbilityCard
            key={a.key}
            ability={a}
            error={errors[a.key]}
            busy={busy(a)}
            onOpen={() => setOpen(a.key)}
            action={button(a)}
          />
        ))}
      </ul>
      <Sheet open={!!opened} onOpenChange={(next) => !next && setOpen(null)}>
        <SheetContent className="flex w-full flex-col gap-0 p-0 text-[13px] sm:max-w-md">
          {opened && (
            <AbilitySheet
              ability={opened}
              error={errors[opened.key]}
              action={button(opened)}
              onClose={() => setOpen(null)}
            />
          )}
        </SheetContent>
      </Sheet>
      <AlertDialog open={!!removing} onOpenChange={(next) => !next && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {removing?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              It leaves your {kind === 'agent' ? 'agents' : 'skills'}, with any changes you made and its tests. You can
              add it again from here.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction
              className={buttonVariants({ variant: 'destructive' })}
              onClick={() => {
                if (removing) remove.mutate(removing)
                setRemoving(null)
              }}
            >
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}

/** Add when it isn't in the shop (unless it needs setup first), Remove once it is. */
function AddButton({
  ability: a,
  busy,
  onAdd,
  onRemove,
}: {
  ability: Ability
  busy: boolean
  onAdd: () => void
  onRemove: () => void
}) {
  const canEdit = useAbility().can('update', 'Workspace')
  if (a.ref)
    return (
      <Button
        size="sm"
        variant="ghost"
        className="text-muted-foreground"
        disabled={!canEdit || busy}
        onClick={onRemove}
        aria-label={`Remove ${a.name}`}
      >
        {busy && <Spinner data-icon="inline-start" />}
        Remove
      </Button>
    )
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={!canEdit || busy || a.needs.length > 0}
      onClick={onAdd}
      aria-label={`Add ${a.name}`}
    >
      {busy ? <Spinner data-icon="inline-start" /> : <Plus data-icon="inline-start" />}
      Add
    </Button>
  )
}

/** Switching one on or off, refreshing everything it touches; `onError` keeps why it stayed off. */
function useSwitch(onError: (key: string, error: string) => void) {
  const refresh = useRefresh()
  return useMutation({
    mutationFn: ({ key, on }: { key: string; on: boolean }) => switchAbility(key, on),
    onSuccess: (result, { key }) => {
      if (result.error) onError(key, result.error)
    },
    onError: (err, { key }) => {
      onError(key, err.message)
      toast.error(err.message)
    },
    onSettled: refresh,
  })
}

/** Takes a prebuilt one out of the shop: the skill or agent itself, with its tests. */
function useRemove() {
  const refresh = useRefresh()
  return useMutation({
    mutationFn: async (a: Ability) => {
      if (a.kind === 'skill') await deletePlaybook(a.ref ?? '')
      else await deleteAgent(a.ref ?? '')
    },
    onSuccess: (_, a) => toast.success(`Removed ${a.name}`),
    onError: (err) => toast.error(err.message),
    onSettled: refresh,
  })
}

function useRefresh() {
  const queryClient = useQueryClient()
  return () =>
    Promise.all(
      [abilitiesQuery, agentsQuery, agentsOverviewQuery, playbooksQuery, libraryQuery, testChatsQuery].map((q) =>
        queryClient.invalidateQueries({ queryKey: q.queryKey }),
      ),
    )
}

/** A prebuilt one as a card, the same shape as the agent and skill cards; the card opens it, the button adds it. */
function AbilityCard({
  ability: a,
  error,
  busy,
  onOpen,
  action,
}: {
  ability: Ability
  error: string | undefined
  busy: boolean
  onOpen: () => void
  action: ReactNode
}) {
  const status = statusOf(a, error, busy)
  return (
    <li className="relative flex h-full flex-col gap-3 rounded-[10px] border p-3.5 transition-colors hover:bg-accent/40">
      <span className="flex items-start gap-3">
        <IconTile icon={a.icon} size="xl" />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <button
            type="button"
            onClick={onOpen}
            className="truncate text-start font-medium text-foreground after:absolute after:inset-0"
          >
            {a.name}
          </button>
          <span className="line-clamp-2 text-muted-foreground">{ownerText(a.does)}</span>
        </span>
      </span>
      <span className="relative z-10 mt-auto flex items-center gap-2 border-t pt-2.5 text-xs">
        <span
          className={cn(
            'flex min-w-0 flex-1 items-center gap-1.5 truncate text-muted-foreground',
            status?.tone === 'on' && 'text-ai',
            status?.tone === 'warn' && 'text-warning',
          )}
        >
          {status?.tone === 'added' && <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-success" />}
          <span className="truncate">{status?.text}</span>
        </span>
        {action}
      </span>
    </li>
  )
}

/** One ability opened: how it's doing, an example chat, its steps and what it uses, and its page. */
function AbilitySheet({
  ability: a,
  error,
  action,
  onClose,
}: {
  ability: Ability
  error: string | undefined
  action: ReactNode
  onClose: () => void
}) {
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
        {action}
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
            <span className="ps-1 text-xs text-faint-foreground">{a.did}</span>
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
                  <span>{ownerText(step)}</span>
                </li>
              ))}
            </ol>
          </section>
        )}
        {a.key === 'library:product-finder' && (
          <Link to="/review" search={{ tab: 'results' }} className="text-foreground underline underline-offset-2">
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
          {a.ref ? 'Change how it works on its page.' : 'Add it to change it.'}
        </span>
        <Button disabled={!a.ref} onClick={open}>
          Open
        </Button>
      </SheetFooter>
    </>
  )
}
