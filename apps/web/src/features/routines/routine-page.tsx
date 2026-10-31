import {
  describeTrigger,
  formatMoney,
  formatUsd,
  ROUTINE_EVERY_HOURS,
  ROUTINE_MAX_TRIGGERS,
  type RoutineItem,
  type RoutineRunItem,
  type RoutineRunStatus,
  type RoutineTrigger,
  timedTriggerSchema,
} from '@omni/shared'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useRouter } from '@tanstack/react-router'
import { differenceInSeconds, format, isThisYear, isToday, isYesterday } from 'date-fns'
import { ArrowLeft, ClipboardCheck, History, Pencil, Play, Plus, Trash2, TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Rich } from '@/components/rich-text'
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
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { Trace, TraceIcon, TraceLine, TraceTitle } from '@/components/ui/trace'
import { initialOf } from '@/features/agents/meta'
import { useAgents } from '@/features/agents/use-agents'
import { FollowUps } from '@/features/goals'
import { GoalSheet } from '@/features/goals/goal-sheet'
import { ExplainSheet } from '@/features/inbox/explain-sheet'
import { useAbility } from '@/hooks/use-ability'
import {
  deleteRoutine,
  goalStatsQuery,
  routineRunsQuery,
  routinesQuery,
  runRoutineNow,
  updateRoutine,
  workspaceQuery,
} from '@/lib/api'
import { cn } from '@/lib/utils'
import { Preview, RoutineForm, toForm } from './routine-form'
import { TriggerIcon } from './trigger-icon'

export const RUN_STATUS: Record<RoutineRunStatus, { label: string; tone: 'ai' | 'success' | 'danger' | 'muted' }> = {
  running: { label: 'Running', tone: 'ai' },
  done: { label: 'Reported', tone: 'success' },
  quiet: { label: 'All calm', tone: 'muted' },
  failed: { label: 'Failed', tone: 'danger' },
  skipped: { label: 'Skipped', tone: 'muted' },
}

// One quiet colour for runs that went fine; only a failure stands out.
export const RUN_DOT: Record<RoutineRunStatus, string> = {
  running: 'bg-foreground/40 animate-pulse',
  done: 'bg-foreground/40',
  quiet: 'bg-foreground/20',
  failed: 'bg-destructive',
  skipped: 'bg-foreground/15',
}

const SOURCE = { schedule: 'On schedule', event: 'On an event', manual: 'Run by hand' } as const
const CHANNEL = { inbox: 'the bell', telegram: 'Telegram' } as const
const NOTIFY = { always: 'after every run', needed: 'when something needs you', never: 'never' } as const

const ACTION_LABEL: Record<string, string> = {
  reminded: 'Reminded',
  assigned: 'Assigned',
  goal: 'Started a goal',
  suggested: 'Suggested',
}

const when = (iso: string) => {
  const d = new Date(iso)
  if (isToday(d)) return `Today, ${format(d, 'HH:mm')}`
  if (isYesterday(d)) return `Yesterday, ${format(d, 'HH:mm')}`
  return format(d, isThisYear(d) ? 'd MMM, HH:mm' : 'd MMM yyyy, HH:mm')
}

/** The first line of a report as plain text, for the run list. */
const preview = (run: RoutineRunItem) =>
  (run.report || run.error || '')
    .split('\n')
    .find((l) => l.trim())
    ?.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*#>`_-]+/g, ' ')
    .trim() ?? ''

/**
 * One automation on its own page: what it does and when, with every run on the left and the chosen run's full
 * report, what it did, its cost and "Why?" on the right. One that messages customers shows who it's working on.
 */
export function RoutinePage({
  routineId,
  runId,
  view,
}: {
  routineId: string
  runId?: string
  view: 'activity' | 'setup'
}) {
  const { nameOf } = useAgents()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const canEdit = useAbility().can('update', 'Workspace')
  const { data: routines, isPending } = useQuery(routinesQuery)
  const { data: workspace } = useQuery(workspaceQuery)
  const routine = routines?.find((r) => r.id === routineId) ?? null
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [goal, setGoal] = useState<string | null>(null)
  // Older links opened setup in place; it's a dialog now.
  const [editing, setEditing] = useState(view === 'setup')

  const toggle = useMutation({
    mutationFn: (enabled: boolean) => updateRoutine(routineId, { enabled }),
    onSuccess: (saved) => {
      toast.success(`${saved.name} ${saved.enabled ? 'on' : 'off'}`)
      void queryClient.invalidateQueries({ queryKey: ['routines'] })
    },
    onError: (err) => toast.error(err.message),
  })
  const run = useMutation({
    mutationFn: () => runRoutineNow(routineId),
    onSuccess: (result) => {
      if (result.status === 'failed') toast.error(result.error ?? 'The run failed')
      else toast.success(result.status === 'quiet' ? 'Done: all calm' : 'Done')
      void queryClient.invalidateQueries({ queryKey: ['routines'] })
      void navigate({ to: '/autopilot/$routineId', params: { routineId }, search: { run: result.id }, replace: true })
    },
    onError: (err) => toast.error(err.message),
  })
  const remove = useMutation({
    mutationFn: () => deleteRoutine(routineId),
    onSuccess: () => {
      toast.success('Deleted')
      void queryClient.invalidateQueries({ queryKey: ['routines'] })
      void navigate({ to: '/autopilot' })
    },
    onError: (err) => toast.error(err.message),
  })

  if (isPending) return <Skeleton className="m-7 h-96 rounded-[12px]" />
  if (!routine)
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 text-[13px] text-muted-foreground">
        This automation was deleted.
        <Button asChild variant="outline" size="sm">
          <Link to="/autopilot">Back to Autopilot</Link>
        </Button>
      </div>
    )

  const enabled = toggle.isPending ? Boolean(toggle.variables) : routine.enabled
  const zone = workspace?.timezone ?? 'UTC'
  const event = Boolean(routine.followUp) || routine.trigger.type === 'event'
  const agentKey = routine.followUp ? 'sales' : routine.agentKey
  const reports = routine.channels.map((c) => CHANNEL[c]).join(' and ')

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto text-[13px]">
      <div className="flex w-full max-w-3xl flex-col gap-8 px-4 pt-4 pb-16 md:px-7 md:pt-5">
        <div className="flex flex-col gap-3">
          {/* An event belongs to its agent; a timed job to Autopilot. */}
          {event ? (
            <Link
              to="/agents/$agentId"
              params={{ agentId: agentKey }}
              search={{ tab: 'wakes' }}
              className="flex w-fit items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
            >
              <ArrowLeft className="size-3.5" />
              {nameOf(agentKey)}
            </Link>
          ) : (
            <Link
              to="/autopilot"
              className="flex w-fit items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
            >
              <ArrowLeft className="size-3.5" />
              Autopilot
            </Link>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <TriggerIcon trigger={routine.trigger} className={cn(!enabled && 'bg-muted text-muted-foreground')} />
            <h1 className="min-w-0 flex-[1_1_200px] text-xl font-semibold tracking-[-0.015em] text-foreground">
              {routine.name}
            </h1>
            <span className="flex items-center gap-2 text-muted-foreground">
              <Switch
                checked={enabled}
                disabled={!canEdit || toggle.isPending}
                onCheckedChange={(v) => toggle.mutate(v)}
                aria-label={`${routine.name} on or off`}
              />
              {enabled ? 'On' : 'Off'}
            </span>
            {canEdit && (
              <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
                <Pencil data-icon="inline-start" />
                Edit
              </Button>
            )}
            {canEdit && !routine.followUp && (
              <Button size="sm" disabled={run.isPending} onClick={() => run.mutate()}>
                {run.isPending ? <Spinner data-icon="inline-start" /> : <Play data-icon="inline-start" />}
                {run.isPending ? 'Running…' : 'Run now'}
              </Button>
            )}
          </div>
          {routine.pausedReason && (
            <div className="flex gap-2 rounded-[10px] bg-warning/10 px-3 py-2.5 text-warning-foreground">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" />
              <span className="text-pretty">{routine.pausedReason} Turn it back on once fixed.</span>
            </div>
          )}
        </div>

        <Section title="Properties">
          <dl className="grid gap-x-8 gap-y-3 sm:grid-cols-2">
            <Property label="Agent">
              <span className="flex items-center gap-2">
                <span className="flex size-5 items-center justify-center rounded-md bg-muted text-[10px] font-semibold">
                  {initialOf(nameOf(agentKey))}
                </span>
                {nameOf(agentKey)}
              </span>
            </Property>
            <Property label={routine.followUp ? 'Messages' : 'Tells you'}>
              {routine.followUp
                ? 'The customer, in their chat'
                : routine.notify === 'never'
                  ? 'Never, keeps a history'
                  : `In ${reports}, ${NOTIFY[routine.notify]}`}
            </Property>
            {!routine.followUp && (
              <Property label="Can use">
                {routine.toolsets.length ? routine.toolsets.map((t) => TOOLSET_SHORT[t]).join(', ') : 'Nothing extra'}
              </Property>
            )}
            <Property label="Made">{when(routine.createdAt)}</Property>
          </dl>
        </Section>

        <Section
          title={routine.followUp ? 'Goal' : 'Runbook'}
          hint={routine.followUp ? undefined : 'Read by the agent on every run'}
        >
          <div className="rounded-xl border px-4 py-3.5 text-pretty text-foreground">
            <Rich text={routine.instructions} onLink={() => undefined} />
          </div>
        </Section>

        {event ? (
          <Section title="Trigger">
            <div className="flex items-start gap-3 rounded-xl border px-4 py-3">
              <TriggerIcon trigger={routine.trigger} />
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="font-medium text-foreground">{describeTrigger(routine.trigger)}</span>
                <span className="text-xs text-muted-foreground">Each time it happens</span>
              </div>
            </div>
            {routine.followUp && <Preview v={toForm(routine)} zone={zone} />}
          </Section>
        ) : (
          <Triggers routine={routine} zone={zone} canEdit={canEdit} />
        )}

        {routine.followUp ? (
          <Section title="Customers">
            <FollowUpNumbers routine={routine} />
            <FollowUps routine={routine.id} onOpen={setGoal} hideStats />
          </Section>
        ) : (
          <Runs routine={routine} runId={runId} />
        )}

        {canEdit && (
          <Section title="Danger zone">
            <Button
              size="sm"
              variant="ghost"
              className="w-fit text-destructive hover:bg-destructive/10 hover:text-destructive"
              onClick={() => setConfirmDelete(true)}
            >
              <Trash2 data-icon="inline-start" />
              Delete {event ? 'event' : 'job'}
            </Button>
          </Section>
        )}
      </div>

      <Dialog open={editing} onOpenChange={setEditing}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-5xl">
          <DialogHeader>
            <DialogTitle>Edit {event ? 'event' : 'job'}</DialogTitle>
            <DialogDescription>Once saved, it runs on its own until you pause it.</DialogDescription>
          </DialogHeader>
          {editing && <RoutineForm key={routine.id} routine={routine} onDone={() => setEditing(false)} />}
        </DialogContent>
      </Dialog>
      <GoalSheet goalId={goal} onClose={() => setGoal(null)} />
      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete “{routine.name}”?</AlertDialogTitle>
            <AlertDialogDescription>
              It stops running and its history goes. Ready-made ones can be added again from the examples.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => remove.mutate()}
              className="bg-destructive text-white hover:bg-destructive/90"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

function Section({
  title,
  hint,
  action,
  children,
}: {
  title: string
  hint?: string
  action?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <section className="flex flex-col gap-2.5">
      <div className="flex items-center justify-between gap-3">
        <h2 className="flex items-baseline gap-2 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
          {title}
          {hint && <span className="font-normal tracking-normal normal-case">{hint}</span>}
        </h2>
        {action}
      </div>
      {children}
    </section>
  )
}

function Property({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-foreground">{children}</dd>
    </div>
  )
}

const TOOLSET_SHORT: Record<string, string> = {
  shop: 'shop data',
  team: 'team and chats',
  outreach: 'customer follow-ups',
  learning: 'learning from chats',
  files: 'files',
}

/** Run history, newest first and paged on the server; a run opens in place with its full report. */
function Runs({ routine, runId }: { routine: RoutineItem; runId?: string }) {
  const navigate = useNavigate()
  const { data, isPending, fetchNextPage, hasNextPage, isFetchingNextPage } = useInfiniteQuery(
    routineRunsQuery(routine.id),
  )
  const runs = data?.pages.flat() ?? []
  const pick = (id: string) =>
    navigate({
      to: '/autopilot/$routineId',
      params: { routineId: routine.id },
      search: id === runId ? {} : { run: id },
      replace: true,
    })

  return (
    <Section title="Run history">
      {isPending ? (
        <Skeleton className="h-40 rounded-xl" />
      ) : runs.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed px-6 py-10 text-center">
          <History className="size-5 text-muted-foreground" />
          <span className="font-medium text-foreground">No runs yet</span>
          <span className="text-muted-foreground">
            It runs {describeTrigger(routine.trigger).toLowerCase()}. Use Run now to try it.
          </span>
        </div>
      ) : (
        <ul className="flex flex-col divide-y rounded-xl border">
          {runs.map((r) => (
            <li key={r.id}>
              <button
                type="button"
                onClick={() => pick(r.id)}
                aria-expanded={runId === r.id}
                className="flex w-full items-center gap-3 px-4 py-2.5 text-start transition-colors hover:bg-accent/60"
              >
                <span className={cn('size-1.5 shrink-0 rounded-full', RUN_DOT[r.status])} />
                <span
                  className={cn(
                    'w-20 shrink-0 text-xs font-medium',
                    r.status === 'failed' ? 'text-destructive' : 'text-foreground',
                  )}
                >
                  {RUN_STATUS[r.status].label}
                </span>
                <span className="hidden w-24 shrink-0 text-xs text-muted-foreground sm:block">{SOURCE[r.source]}</span>
                <span
                  className={cn(
                    'min-w-0 flex-1 truncate text-xs',
                    r.status === 'failed' ? 'text-destructive' : 'text-muted-foreground',
                  )}
                >
                  {preview(r)}
                </span>
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{when(r.startedAt)}</span>
              </button>
              {runId === r.id && (
                <div className="px-4 pb-4">
                  <RunReport run={r} />
                </div>
              )}
            </li>
          ))}
          {hasNextPage && (
            <li>
              <button
                type="button"
                disabled={isFetchingNextPage}
                onClick={() => void fetchNextPage()}
                className="w-full px-4 py-2.5 text-start text-xs font-medium text-muted-foreground hover:bg-accent/60 hover:text-foreground"
              >
                {isFetchingNextPage ? 'Loading…' : 'Show more'}
              </button>
            </li>
          )}
        </ul>
      )}
    </Section>
  )
}

/** A small number with its label, for the row at the top of the page. */
function Stat({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: 'bad' }) {
  return (
    <div className="flex flex-col gap-1 rounded-[12px] border px-4 py-3">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className={cn('text-lg font-semibold text-foreground tabular-nums', tone === 'bad' && 'text-destructive')}>
        {value}
      </span>
      {hint && <span className="truncate text-xs text-faint-foreground">{hint}</span>}
    </div>
  )
}

function FollowUpNumbers({ routine }: { routine: RoutineItem }) {
  const { data: stats } = useQuery(goalStatsQuery(routine.id))
  const { data: workspace } = useQuery(workspaceQuery)
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
      <Stat label="Working on now" value={String(stats?.active ?? routine.running)} hint="Customers in progress" />
      <Stat label="Reached the goal" value={String(stats?.done ?? 0)} hint="Last 30 days" />
      <Stat
        label="Needed a teammate"
        value={String(stats?.failed ?? 0)}
        tone={stats?.failed ? 'bad' : undefined}
        hint="Gave up, last 30 days"
      />
      <Stat
        label="Paid after reminders"
        value={formatMoney(stats?.paid ?? 0, workspace?.currency ?? 'USD')}
        hint="Last 30 days"
      />
    </div>
  )
}

function RunReport({ run }: { run: RoutineRunItem }) {
  const router = useRouter()
  const [why, setWhy] = useState(false)
  const status = RUN_STATUS[run.status]
  const took = run.finishedAt ? differenceInSeconds(new Date(run.finishedAt), new Date(run.startedAt)) : null
  const text = run.report || run.error

  return (
    <article className="flex flex-col gap-4 rounded-[12px] border p-5">
      <header className="flex flex-wrap items-center gap-2">
        <Badge variant={status.tone}>{status.label}</Badge>
        <span className="text-xs text-muted-foreground">
          {when(run.startedAt)} · {SOURCE[run.source]}
          {took !== null && ` · took ${took < 60 ? `${took}s` : `${Math.round(took / 60)} min`}`}
          {run.cost !== null && ` · ${formatUsd(run.cost)}`}
        </span>
        {run.hasTrace && (
          <button
            type="button"
            onClick={() => setWhy(true)}
            className="ms-auto text-xs font-medium text-foreground underline-offset-2 hover:underline"
          >
            Why?
          </button>
        )}
      </header>
      {text ? (
        <div
          className={cn(
            'text-pretty text-[14px] leading-relaxed',
            run.error && !run.report ? 'text-destructive' : 'text-foreground',
          )}
        >
          <Rich text={text} onLink={(href) => void router.navigate({ href })} />
        </div>
      ) : (
        <p className="text-muted-foreground">
          {run.status === 'running' ? 'Still running…' : 'Nothing to report this time.'}
        </p>
      )}
      {run.actions.length > 0 && (
        <section className="flex flex-col gap-2 border-t pt-4">
          <h3 className="text-xs font-medium text-muted-foreground">What it did</h3>
          <Trace>
            {run.actions.map((a) => (
              <TraceLine key={`${a.kind}-${a.detail}`}>
                <TraceIcon>
                  <ClipboardCheck className="text-muted-foreground" />
                </TraceIcon>
                <TraceTitle className="whitespace-normal">
                  <span className="font-medium text-foreground">{ACTION_LABEL[a.kind] ?? a.kind}</span> · {a.detail}
                </TraceTitle>
              </TraceLine>
            ))}
          </Trace>
        </section>
      )}
      <ExplainSheet messageId={null} routineRunId={why ? run.id : null} onClose={() => setWhy(false)} />
    </article>
  )
}

/**
 * An Autopilot job's times, each firing on its own (as in Paperclip): add another, or remove one. The last one
 * stays, since a job needs a time to run.
 */
function Triggers({ routine, zone, canEdit }: { routine: RoutineItem; zone: string; canEdit: boolean }) {
  const queryClient = useQueryClient()
  const [adding, setAdding] = useState(false)
  const times = [routine.trigger, ...routine.extraTriggers]
  const save = useMutation({
    mutationFn: (next: RoutineTrigger[]) => {
      const [first, ...extra] = next
      const timed = extra.filter((t): t is Exclude<RoutineTrigger, { type: 'event' }> => t.type !== 'event')
      return updateRoutine(routine.id, { ...(first ? { trigger: first } : {}), extraTriggers: timed })
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['routines'] })
      setAdding(false)
    },
    onError: (err) => toast.error(err.message),
  })
  const full = times.length >= ROUTINE_MAX_TRIGGERS
  return (
    <Section
      title="Triggers"
      action={
        canEdit && (
          <Button size="sm" variant="ghost" className="h-7" disabled={full} onClick={() => setAdding(true)}>
            <Plus data-icon="inline-start" />
            Add trigger
          </Button>
        )
      }
    >
      <ul className="flex flex-col divide-y rounded-xl border">
        {times.map((t, i) => (
          <li key={JSON.stringify(t)} className="flex items-center gap-3 px-4 py-3">
            <TriggerIcon trigger={t} />
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="font-medium text-foreground">{describeTrigger(t)}</span>
              <span className="text-xs text-muted-foreground">
                {t.type === 'once'
                  ? 'Runs once, then this time is removed'
                  : `${(('timezone' in t && t.timezone) || zone).split('/').pop()?.replaceAll('_', ' ')} time`}
              </span>
            </div>
            {canEdit && (
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={`Remove ${describeTrigger(t)}`}
                title={times.length === 1 ? 'A job needs at least one time' : 'Remove'}
                disabled={times.length === 1 || save.isPending}
                onClick={() => save.mutate(times.filter((_, k) => k !== i))}
              >
                <Trash2 />
              </Button>
            )}
          </li>
        ))}
      </ul>
      <Dialog open={adding} onOpenChange={setAdding}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Add trigger</DialogTitle>
            <DialogDescription>Another time this job runs. Each one fires on its own.</DialogDescription>
          </DialogHeader>
          {adding && (
            <TriggerPicker
              saving={save.isPending}
              onAdd={(t) =>
                times.some((x) => JSON.stringify(x) === JSON.stringify(t))
                  ? toast.error('It already runs at that time')
                  : save.mutate([...times, t])
              }
            />
          )}
        </DialogContent>
      </Dialog>
    </Section>
  )
}

const WEEK = [
  ['sun', 'S'],
  ['mon', 'M'],
  ['tue', 'T'],
  ['wed', 'W'],
  ['thu', 'T'],
  ['fri', 'F'],
  ['sat', 'S'],
] as const
const isoDay = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** Picks one time: every day, some days, a regular check-in, or once. In the shop's time zone. */
function TriggerPicker({ saving, onAdd }: { saving: boolean; onAdd: (t: RoutineTrigger) => void }) {
  const [kind, setKind] = useState<'daily' | 'weekly' | 'hourly' | 'once'>('daily')
  const [time, setTime] = useState('09:00')
  const [days, setDays] = useState<number[]>([1, 2, 3, 4, 5])
  const [hours, setHours] = useState<(typeof ROUTINE_EVERY_HOURS)[number]>(3)
  const [date, setDate] = useState(isoDay(new Date(Date.now() + 86_400_000)))
  const trigger: RoutineTrigger =
    kind === 'daily'
      ? { type: 'daily', time }
      : kind === 'weekly'
        ? { type: 'weekly', time, days }
        : kind === 'hourly'
          ? { type: 'hourly', hours }
          : { type: 'once', at: `${date}T${time}` }
  const valid = timedTriggerSchema.safeParse(trigger).success
  return (
    <div className="flex flex-col gap-4 text-[13px]">
      <div className="flex flex-wrap gap-1.5">
        {(
          [
            ['daily', 'Every day'],
            ['weekly', 'Some days'],
            ['hourly', 'Check in regularly'],
            ['once', 'Once'],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={kind === value}
            onClick={() => setKind(value)}
            className={cn(
              'h-7 rounded-full border px-3 text-xs font-medium transition-colors',
              kind === value
                ? 'border-foreground/25 bg-muted text-foreground'
                : 'text-muted-foreground hover:bg-accent',
            )}
          >
            {label}
          </button>
        ))}
      </div>
      {kind === 'weekly' && (
        <fieldset className="flex gap-1.5" aria-label="Days">
          {WEEK.map(([day, d], i) => (
            <button
              key={day}
              type="button"
              aria-pressed={days.includes(i)}
              onClick={() => setDays((list) => (list.includes(i) ? list.filter((x) => x !== i) : [...list, i]))}
              className={cn(
                'size-8 rounded-full border text-xs font-medium',
                days.includes(i) ? 'border-foreground/25 bg-muted text-foreground' : 'text-muted-foreground',
              )}
            >
              {d}
            </button>
          ))}
        </fieldset>
      )}
      {kind === 'hourly' ? (
        <label className="flex items-center gap-2 text-muted-foreground">
          Every
          <select
            value={hours}
            onChange={(e) => setHours(Number(e.target.value) as (typeof ROUTINE_EVERY_HOURS)[number])}
            className="h-8 rounded-md border bg-transparent px-2 text-foreground"
          >
            {ROUTINE_EVERY_HOURS.map((h) => (
              <option key={h} value={h}>
                {h === 1 ? 'hour' : `${h} hours`}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <div className="flex gap-3">
          {kind === 'once' && (
            <Input
              type="date"
              min={isoDay(new Date())}
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-40"
              aria-label="Day"
            />
          )}
          <Input
            type="time"
            value={time}
            onChange={(e) => setTime(e.target.value)}
            className="w-32"
            aria-label="Time"
          />
        </div>
      )}
      <p className="text-xs text-muted-foreground">{valid ? describeTrigger(trigger) : 'Pick a day'}</p>
      <div className="flex justify-end">
        <Button disabled={!valid || saving} onClick={() => onAdd(trigger)}>
          Add trigger
        </Button>
      </div>
    </div>
  )
}
