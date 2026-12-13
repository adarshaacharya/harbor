import {
  type AgentId,
  type AgentSummary,
  type AgentTrial,
  type AgentTrialChanges,
  MAX_TRIAL_CUSTOMERS,
  pct,
  TRIAL_SHARES,
  type TrialAudience,
  type TrialShare,
  type TrialSide,
  type TrialVerdict,
  trialPace,
} from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { CircleAlert, X } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Spinner } from '@/components/ui/spinner'
import { useAbility } from '@/hooks/use-ability'
import {
  agentsQuery,
  agentTrialsQuery,
  aiSettingsQuery,
  applyAgentTrial,
  raiseTrialShare,
  revisionsQuery,
  startAgentTrial,
  stopAgentTrial,
} from '@/lib/api'
import { cn } from '@/lib/utils'
import { InstructionsHistory } from './agent-parts'
import { AddTester } from './testers'

/** Whether the agent is trying new words on some chats: its words are locked until then. */
export function useTrialRunning(agentId: string) {
  const { data } = useQuery(agentTrialsQuery(agentId))
  return Boolean(data?.running)
}

const VERDICT: Record<TrialVerdict, { label: string; tone: string }> = {
  better: { label: 'Doing better', tone: 'bg-success/10 text-success' },
  same: { label: 'About the same', tone: 'bg-muted text-muted-foreground' },
  worse: { label: 'Doing worse', tone: 'bg-destructive/10 text-destructive' },
  too_early: { label: 'Too early to tell', tone: 'bg-muted text-muted-foreground' },
}

const audienceText = (a: TrialAudience, customers: AgentTrial['customers']) =>
  a.kind === 'share'
    ? `${a.share}% of chats`
    : customers.length === 1
      ? (customers[0]?.name ?? '1 customer')
      : `${customers.length} customers you picked`

/** The lines a trial adds and removes, against the words it was made from. */
function changedLines(t: Pick<AgentTrial, 'changes' | 'before'>) {
  const diff = (now: string[] | undefined, was: string[]) =>
    now ? { added: now.filter((l) => !was.includes(l)), removed: was.filter((l) => !now.includes(l)) } : null
  const steps = diff(t.changes.steps, t.before.steps)
  const handOver = diff(t.changes.handOver, t.before.handOver)
  return {
    added: [...(steps?.added ?? []), ...(handOver?.added.map((l) => `Hand over: ${l}`) ?? [])],
    removed: [...(steps?.removed ?? []), ...(handOver?.removed.map((l) => `Hand over: ${l}`) ?? [])],
  }
}

function WhatChanged({ trial }: { trial: Pick<AgentTrial, 'changes' | 'before'> }) {
  const { added, removed } = changedLines(trial)
  if (!added.length && !removed.length) return <p className="text-muted-foreground">Steps in a new order</p>
  return (
    <ul className="flex flex-col gap-1">
      {added.map((l) => (
        <li key={`+${l}`} className="flex gap-2">
          <span className="w-2.5 shrink-0 font-mono text-success">+</span>
          <span className="text-foreground">{l}</span>
        </li>
      ))}
      {removed.map((l) => (
        <li key={`-${l}`} className="flex gap-2">
          <span className="w-2.5 shrink-0 font-mono text-destructive">−</span>
          <span className="text-muted-foreground">{l}</span>
        </li>
      ))}
    </ul>
  )
}

/** One number for each side, with how far the new version is from the current one. */
function Row({
  label,
  trial,
  current,
  of,
  lowerIsBetter,
}: {
  label: string
  trial: TrialSide
  current: TrialSide
  of: (s: TrialSide) => [number, number]
  lowerIsBetter?: boolean
}) {
  const a = pct(...of(trial))
  const b = pct(...of(current))
  const gap = a !== null && b !== null ? a - b : null
  const good = gap !== null && gap !== 0 && (lowerIsBetter ? gap < 0 : gap > 0)
  return (
    <tr className="border-t">
      <td className="py-2 ps-3.5 text-start">{label}</td>
      <td className="py-2 pe-3.5 text-end font-medium text-foreground tabular-nums">
        {a === null ? '–' : `${a}%`}
        {gap !== null && gap !== 0 && (
          <span className={cn('ms-1.5 text-xs', good ? 'text-success' : 'text-destructive')}>
            {gap > 0 ? `+${gap}` : `−${Math.abs(gap)}`}
          </span>
        )}
      </td>
      <td className="py-2 pe-3.5 text-end tabular-nums">{b === null ? '–' : `${b}%`}</td>
    </tr>
  )
}

function useTrialAction(agentId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (act: () => Promise<unknown>) => act(),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: agentTrialsQuery(agentId).queryKey })
      void queryClient.invalidateQueries({ queryKey: agentsQuery.queryKey })
      void queryClient.invalidateQueries({ queryKey: aiSettingsQuery.queryKey })
    },
    onError: (err) => toast.error(err.message),
  })
}

/**
 * The new version being tried on some chats, against the current one on the same days' chats (Intercom Fin's
 * gradual rollout): Use for all, give it more chats, or stop. Shows a trial that stopped by itself until dismissed.
 */
export function TrialCard({ agent }: { agent: AgentSummary }) {
  const canEdit = useAbility().can('update', 'Workspace')
  const { data } = useQuery(agentTrialsQuery(agent.id))
  const act = useTrialAction(agent.id)
  const [dismissed, setDismissed] = useState(() => readDismissed())
  const running = data?.running
  const stopped = data?.past[0]
  if (!running) {
    if (!stopped?.stopReason || dismissed.includes(stopped.id) || !recent(stopped.endedAt)) return null
    return (
      <StoppedNotice
        trial={stopped}
        onDismiss={() => {
          const next = [...dismissed, stopped.id]
          setDismissed(next)
          writeDismissed(next)
        }}
      />
    )
  }
  const days = Math.max(1, Math.ceil((Date.now() - new Date(running.startedAt).getTime()) / 86_400_000))
  const { verdict, verdictLine, trial, current, audience } = running
  const next = audience.kind === 'share' ? TRIAL_SHARES.find((s) => s > audience.share) : undefined
  return (
    <section
      aria-label="Trying a new version"
      className="flex max-w-3xl flex-col overflow-hidden rounded-[12px] border"
    >
      <div className="flex flex-wrap items-center gap-2 border-b px-3.5 py-2.5">
        <h2 className="font-semibold text-foreground">New version on {audienceText(audience, running.customers)}</h2>
        <span className="text-muted-foreground">· day {days} of trying</span>
        <span className="flex-1" />
        {canEdit && (
          <>
            <Button
              size="sm"
              variant="ghost"
              disabled={act.isPending}
              onClick={() => act.mutate(() => stopAgentTrial(agent.id, running.id))}
            >
              Stop
            </Button>
            {next && (
              <Button
                size="sm"
                variant="outline"
                disabled={act.isPending}
                onClick={() => act.mutate(() => raiseTrialShare(agent.id, running.id, next as TrialShare))}
              >
                Raise to {next}%
              </Button>
            )}
            <Button
              size="sm"
              disabled={act.isPending}
              onClick={() =>
                act.mutate(async () => {
                  await applyAgentTrial(agent.id, running.id)
                  toast.success('The new version answers every chat now')
                })
              }
            >
              Use for all
            </Button>
          </>
        )}
      </div>
      <table className="w-full text-[13px]">
        <thead>
          <tr className="text-xs text-muted-foreground">
            <th className="py-2 ps-3.5 text-start font-normal" />
            <th className="py-2 pe-3.5 text-end font-medium">New version</th>
            <th className="py-2 pe-3.5 text-end font-medium">Current</th>
          </tr>
        </thead>
        <tbody>
          <tr className="border-t">
            <td className="py-2 ps-3.5 text-start">Chats</td>
            <td className="py-2 pe-3.5 text-end font-medium text-foreground tabular-nums">{trial.chats}</td>
            <td className="py-2 pe-3.5 text-end tabular-nums">{current.chats}</td>
          </tr>
          <Row label="Right answers" trial={trial} current={current} of={(s) => [s.right, s.checked]} />
          <Row
            label="Handed to your team"
            trial={trial}
            current={current}
            of={(s) => [s.handedOver, s.chats]}
            lowerIsBetter
          />
          <Row label="Shoppers who bought" trial={trial} current={current} of={(s) => [s.sold, s.shopping]} />
        </tbody>
      </table>
      <div className="flex flex-wrap items-center gap-2 border-t bg-muted/40 px-3.5 py-2.5">
        <span className={cn('rounded-[5px] px-1.5 text-xs font-medium', VERDICT[verdict].tone)}>
          {VERDICT[verdict].label}
        </span>
        <span className="font-medium text-foreground">{verdictLine}</span>
      </div>
      <div className="flex flex-col gap-1.5 border-t px-3.5 py-2.5">
        <span className="text-xs text-muted-foreground">What changed</span>
        <WhatChanged trial={running} />
      </div>
    </section>
  )
}

function StoppedNotice({ trial, onDismiss }: { trial: AgentTrial; onDismiss: () => void }) {
  return (
    <section
      aria-label="Stopped the new version"
      className="flex max-w-3xl gap-3 rounded-[12px] border border-destructive/20 bg-destructive/5 p-3.5"
    >
      <CircleAlert className="mt-0.5 size-4 shrink-0 text-destructive" />
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <h2 className="font-semibold text-foreground">Stopped the new version</h2>
        <p>{trial.stopReason}. Every chat is back on the current version.</p>
        {trial.stopChats.map((c) => (
          <Link
            key={c.conversationId}
            to="/inbox/$conversationId"
            params={{ conversationId: c.conversationId }}
            className="rounded-md bg-background px-2.5 py-1.5 shadow-[inset_0_0_0_1px] shadow-destructive/15 hover:bg-accent"
          >
            <span className="text-muted-foreground">{c.customer ?? 'A customer'} · </span>
            {c.problem}
          </Link>
        ))}
      </div>
      <Button size="icon-sm" variant="ghost" aria-label="Dismiss" onClick={onDismiss}>
        <X />
      </Button>
    </section>
  )
}

const DISMISSED_KEY = 'harbor.trials.dismissed'
const readDismissed = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(DISMISSED_KEY) ?? '[]') as string[]
  } catch {
    return []
  }
}
const writeDismissed = (ids: string[]) => {
  try {
    localStorage.setItem(DISMISSED_KEY, JSON.stringify(ids.slice(-20)))
  } catch {}
}
/** A trial that stopped by itself is news for a few days. */
const recent = (at: string | null) => Boolean(at && Date.now() - new Date(at).getTime() < 3 * 86_400_000)

/**
 * "Try on some chats": opens the sheet to pick who gets the new version. Starting runs the agent's tests with the
 * changes in place; it starts only if they meet the go-live rule.
 */
export function TryOnChats({
  agent,
  changes,
  disabled,
  onStarted,
}: {
  agent: AgentSummary
  /** What the trial changes; null when there's nothing to try (or something else changed too). */
  changes: AgentTrialChanges | null
  disabled?: boolean
  onStarted: () => void
}) {
  const [open, setOpen] = useState(false)
  if (agent.kind !== 'customer' || agent.status !== 'live') return null
  return (
    <>
      <Button type="button" variant="outline" disabled={disabled || !changes} onClick={() => setOpen(true)}>
        Try on some chats
      </Button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent className="flex w-full flex-col gap-0 p-0 text-[13px] sm:max-w-md">
          {open && changes && (
            <StartTrial
              agent={agent}
              changes={changes}
              onDone={() => {
                setOpen(false)
                onStarted()
              }}
              onCancel={() => setOpen(false)}
            />
          )}
        </SheetContent>
      </Sheet>
    </>
  )
}

function StartTrial({
  agent,
  changes,
  onDone,
  onCancel,
}: {
  agent: AgentSummary
  changes: AgentTrialChanges
  onDone: () => void
  onCancel: () => void
}) {
  const queryClient = useQueryClient()
  const { data } = useQuery(agentTrialsQuery(agent.id))
  const [who, setWho] = useState<'customers' | TrialShare>(10)
  const [picked, setPicked] = useState<{ id: string; name: string }[]>([])
  const audience: TrialAudience =
    who === 'customers' ? { kind: 'customers', contactIds: picked.map((p) => p.id) } : { kind: 'share', share: who }
  const start = useMutation({
    mutationFn: () => startAgentTrial(agent.id, { changes, audience }),
    onSuccess: (next) => {
      queryClient.setQueryData(agentTrialsQuery(agent.id).queryKey, next)
      toast.success('Trying the new version')
      onDone()
    },
    // Shown in the sheet, with what to do next, rather than as a toast.
    onError: () => {},
  })
  const perDay = data?.chatsPerDay ?? 0
  const pace = trialPace(perDay, audience)
  const options: { key: 'customers' | TrialShare; title: string; note: string }[] = [
    { key: 'customers', title: 'Customers you pick', note: `Up to ${MAX_TRIAL_CUSTOMERS}` },
    ...TRIAL_SHARES.map((s) => ({
      key: s,
      title: `${s}% of chats`,
      note: perDay ? `About ${Math.max(1, Math.round((perDay * s) / 100))} a day` : 'Each chat keeps one version',
    })),
  ]
  return (
    <>
      <SheetHeader className="border-b px-5 py-3.5">
        <SheetTitle className="pe-8 text-[15px]">Try on some chats</SheetTitle>
        <SheetDescription className="sr-only">Who gets the new version before it is used for all</SheetDescription>
      </SheetHeader>
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-5">
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 font-medium text-foreground">Who gets the new version</legend>
          <div className="grid grid-cols-2 gap-2">
            {options.map((o) => (
              <label
                key={o.key}
                className={cn(
                  'flex cursor-pointer flex-col rounded-[9px] border px-3 py-2.5 has-focus-visible:ring-2 has-focus-visible:ring-ring/50',
                  who === o.key ? 'border-primary shadow-[0_0_0_1px] shadow-primary' : 'hover:bg-accent',
                )}
              >
                <input
                  type="radio"
                  name="trial-who"
                  className="sr-only"
                  checked={who === o.key}
                  onChange={() => setWho(o.key)}
                />
                <span className="font-medium text-foreground">{o.title}</span>
                <span className="text-xs text-muted-foreground">{o.note}</span>
              </label>
            ))}
          </div>
          {who === 'customers' ? (
            <div className="flex flex-wrap items-center gap-1.5">
              {picked.map((p) => (
                <span key={p.id} className="flex items-center gap-1 rounded-md bg-muted py-0.5 ps-2 pe-1 text-xs">
                  {p.name}
                  <button
                    type="button"
                    aria-label={`Remove ${p.name}`}
                    className="rounded-sm p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                    onClick={() => setPicked(picked.filter((x) => x.id !== p.id))}
                  >
                    <X className="size-3" />
                  </button>
                </span>
              ))}
              {picked.length < MAX_TRIAL_CUSTOMERS && (
                <AddTester
                  taken={picked.map((p) => p.id)}
                  onPick={(id, name) => setPicked([...picked, { id, name }])}
                  disabled={false}
                />
              )}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">
              {pace.days ? `A fair answer in about ${pace.days} ${pace.days === 1 ? 'day' : 'days'}. ` : ''}Each chat
              stays on one version.
            </p>
          )}
        </fieldset>
        <div className="flex flex-col gap-2">
          <span className="font-medium text-foreground">Stops by itself if</span>
          <ul className="flex flex-col rounded-[9px] border">
            <li className="px-3 py-2">It gets clearly fewer answers right</li>
            <li className="border-t px-3 py-2">It gets facts wrong in 3 chats</li>
          </ul>
        </div>
        {start.error && (
          <p role="alert" className="rounded-[9px] border border-destructive/20 bg-destructive/5 px-3 py-2">
            {start.error.message}. Fix the steps, or Save for all.
          </p>
        )}
      </div>
      <SheetFooter className="flex-row justify-end gap-2 border-t px-5 py-3">
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button disabled={start.isPending || (who === 'customers' && !picked.length)} onClick={() => start.mutate()}>
          {start.isPending && <Spinner data-icon="inline-start" />}
          {start.isPending ? 'Running its tests' : 'Start trying'}
        </Button>
      </SheetFooter>
    </>
  )
}

const OUTCOME: Record<AgentTrial['status'], string> = { running: 'Trying', used: 'Used for all', stopped: 'Stopped' }

/** The agent's earlier trials: what changed, on how many chats, and how it ended. */
export function PastTrials({ agentId }: { agentId: string }) {
  const { data } = useQuery(agentTrialsQuery(agentId))
  const trials = [...(data?.running ? [data.running] : []), ...(data?.past ?? [])]
  if (!trials.length) return null
  return (
    <section aria-label="Tried on chats" className="flex flex-col gap-2.5">
      <h3 className="font-semibold text-foreground">Tried on chats</h3>
      <ul className="flex flex-col rounded-[10px] border">
        {trials.map((t) => {
          const right = pct(t.trial.right, t.trial.checked)
          return (
            <li key={t.id} className="flex flex-col gap-1.5 border-t px-3.5 py-3 first:border-t-0">
              <div className="flex items-center gap-2">
                <span className="font-medium text-foreground">{audienceText(t.audience, t.customers)}</span>
                <span className="text-xs text-muted-foreground">
                  {new Date(t.startedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}
                  {` · ${t.trial.chats} ${t.trial.chats === 1 ? 'chat' : 'chats'}`}
                  {right !== null ? ` · ${right}% right` : ''}
                </span>
                <span className="flex-1" />
                <span
                  className={cn(
                    'rounded-[5px] px-1.5 text-xs font-medium',
                    t.status === 'used'
                      ? 'bg-success/10 text-success'
                      : t.status === 'running'
                        ? 'bg-ai-soft text-ai'
                        : 'bg-muted text-muted-foreground',
                  )}
                >
                  {OUTCOME[t.status]}
                </span>
              </div>
              {t.stopReason && <p className="text-xs text-destructive">Stopped by itself: {t.stopReason}</p>}
              <WhatChanged trial={t} />
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/** Every saved version of the agent's words, with "Go back to this", and the trials before them. */
export function Versions({ id }: { id: AgentId }) {
  const { data: trials } = useQuery(agentTrialsQuery(id))
  const { data: versions } = useQuery(revisionsQuery('agent', id))
  const nothing = trials && versions && !trials.running && !trials.past.length && versions.length < 2
  return (
    <div className="flex flex-col gap-6">
      {nothing && <p className="text-muted-foreground">Nothing changed yet.</p>}
      <PastTrials agentId={id} />
      <InstructionsHistory id={id} />
    </div>
  )
}
