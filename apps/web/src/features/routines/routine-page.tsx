import {
  describeTrigger,
  formatMoney,
  formatUsd,
  type RoutineItem,
  type RoutineRunItem,
  type RoutineRunStatus,
} from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useRouter } from '@tanstack/react-router'
import { differenceInSeconds, format, isThisYear, isToday, isYesterday } from 'date-fns'
import {
  ArrowLeft,
  ChevronDown,
  ClipboardCheck,
  History,
  MoreHorizontal,
  Play,
  Trash2,
  TriangleAlert,
} from 'lucide-react'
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
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { Trace, TraceIcon, TraceLine, TraceTitle } from '@/components/ui/trace'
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
  const reports = routine.channels.map((c) => CHANNEL[c]).join(' and ')

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto text-[13px]">
      <div className="flex w-full max-w-6xl flex-col gap-4 px-4 pt-4 md:px-7 md:pt-5">
        {/* An event belongs to its agent; a timed job to Autopilot. */}
        {routine.followUp || routine.trigger.type === 'event' ? (
          <Link
            to="/agents/$agentId"
            params={{ agentId: routine.followUp ? 'sales' : routine.agentKey }}
            search={{ tab: 'wakes' }}
            className="flex w-fit items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="size-3.5" />
            {nameOf(routine.followUp ? 'sales' : routine.agentKey)}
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
          <div className="flex min-w-0 flex-[1_1_240px] flex-col gap-0.5">
            <h1 className="text-xl font-semibold tracking-[-0.015em] text-foreground">{routine.name}</h1>
            <p className="text-muted-foreground">
              {describeTrigger(routine.trigger)}
              {!routine.followUp && reports && ` · tells you in ${reports} ${NOTIFY[routine.notify]}`}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className="flex items-center gap-2 pe-1 text-muted-foreground">
              {enabled ? 'On' : 'Off'}
              <Switch
                checked={enabled}
                disabled={!canEdit || toggle.isPending}
                onCheckedChange={(v) => toggle.mutate(v)}
                aria-label={`${routine.name} on or off`}
              />
            </span>
            {canEdit && !routine.followUp && (
              <Button size="sm" disabled={run.isPending} onClick={() => run.mutate()}>
                {run.isPending ? <Spinner data-icon="inline-start" /> : <Play data-icon="inline-start" />}
                {run.isPending ? 'Running…' : 'Run now'}
              </Button>
            )}
            {canEdit && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="icon-sm" variant="ghost" aria-label="More">
                    <MoreHorizontal />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem variant="destructive" onClick={() => setConfirmDelete(true)}>
                    <Trash2 />
                    Delete
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </div>
        {routine.pausedReason && (
          <div className="flex gap-2 rounded-[10px] bg-warning/10 px-3 py-2.5 text-warning-foreground">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" />
            <span className="text-pretty">{routine.pausedReason} Turn it back on once fixed.</span>
          </div>
        )}
      </div>

      <nav className="mt-4 flex w-full max-w-6xl gap-5 border-b px-4 md:px-7">
        {(
          [
            ['activity', routine.followUp ? 'Customers' : 'Runs'],
            ['setup', 'Setup'],
          ] as const
        ).map(([key, label]) => (
          <Link
            key={key}
            to="/autopilot/$routineId"
            params={{ routineId }}
            search={key === 'setup' ? { view: 'setup' } : {}}
            replace
            className={cn(
              '-mb-px border-b-2 py-2.5 font-medium transition-colors',
              view === key
                ? 'border-foreground text-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
          >
            {label}
          </Link>
        ))}
      </nav>
      {view === 'setup' ? (
        <div className="flex w-full max-w-6xl flex-col px-4 pt-6 md:px-7">
          {canEdit ? (
            <RoutineForm key={routine.id} routine={routine} onDone={() => undefined} />
          ) : (
            <p className="text-muted-foreground">Only owners and admins can change automations.</p>
          )}
        </div>
      ) : (
        <div className="flex w-full max-w-6xl flex-col gap-6 px-4 pt-5 pb-10 md:px-7">
          {routine.followUp ? <FollowUpNumbers routine={routine} /> : <RunNumbers routine={routine} />}
          <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
            {routine.followUp ? (
              <section className="flex min-w-0 flex-col gap-3">
                <h2 className="text-sm font-semibold text-foreground">Customers</h2>
                <FollowUps routine={routine.id} onOpen={setGoal} hideStats />
              </section>
            ) : (
              <Runs routine={routine} runId={runId} />
            )}
            <div className="flex flex-col gap-4 lg:sticky lg:top-4">
              <About routine={routine} />
              <Preview v={toForm(routine)} zone={zone} />
            </div>
          </div>
        </div>
      )}
      <GoalSheet goalId={goal} onClose={() => setGoal(null)} />
      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete “{routine.name}”?</AlertDialogTitle>
            <AlertDialogDescription>
              It stops running and its history goes. Ready-made ones can be added again from Templates.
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

/** What the automation is told to do, folded to a few lines. */
function About({ routine }: { routine: RoutineItem }) {
  const [open, setOpen] = useState(false)
  const long = routine.instructions.length > 220
  return (
    <section className="flex h-fit flex-col gap-2 rounded-[12px] border p-4">
      <h2 className="text-xs font-medium text-muted-foreground">{routine.followUp ? 'The goal' : 'What it does'}</h2>
      <div className={cn('text-pretty text-foreground', long && !open && 'line-clamp-5')}>
        <Rich text={routine.instructions} onLink={() => undefined} />
      </div>
      {long && (
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="flex w-fit items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
        >
          {open ? 'Show less' : 'Show all'}
          <ChevronDown className={cn('size-3.5 transition-transform', open && 'rotate-180')} />
        </button>
      )}
    </section>
  )
}

/** Every run on the left; the chosen one (the latest by default) in full on the right. */
function Runs({ routine, runId }: { routine: RoutineItem; runId?: string }) {
  const navigate = useNavigate()
  const { data: runs, isPending } = useQuery(routineRunsQuery(routine.id))
  const selected = runs?.find((r) => r.id === runId) ?? runs?.[0]
  const pick = (id: string) =>
    navigate({ to: '/autopilot/$routineId', params: { routineId: routine.id }, search: { run: id }, replace: true })

  if (isPending) return <Skeleton className="h-64 rounded-[12px]" />
  if (!runs?.length)
    return (
      <div className="flex flex-col items-center gap-2 rounded-[12px] border border-dashed px-6 py-14 text-center">
        <History className="size-5 text-muted-foreground" />
        <span className="font-medium text-foreground">No runs yet</span>
        <span className="text-muted-foreground">
          It runs {describeTrigger(routine.trigger).toLowerCase()}. Use Run now to try it.
        </span>
      </div>
    )
  return (
    <div className="grid min-w-0 items-start gap-4 md:grid-cols-[240px_minmax(0,1fr)]">
      <section className="flex flex-col gap-2">
        <h2 className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <History className="size-3.5" />
          Runs · {runs.length}
        </h2>
        <ul className="flex max-h-[70vh] flex-col overflow-y-auto rounded-[12px] border">
          {runs.map((r) => (
            <li key={r.id} className="border-b last:border-b-0">
              <button
                type="button"
                onClick={() => pick(r.id)}
                aria-current={selected?.id === r.id}
                className={cn(
                  'flex w-full flex-col gap-0.5 px-3 py-2.5 text-start transition-colors hover:bg-accent/60',
                  selected?.id === r.id && 'bg-accent',
                )}
              >
                <span className="flex items-center gap-2">
                  <span className={cn('size-1.5 shrink-0 rounded-full', RUN_DOT[r.status])} />
                  <span className="font-medium text-foreground">{when(r.startedAt)}</span>
                  {r.status === 'failed' && <span className="ms-auto text-xs text-destructive">Failed</span>}
                </span>
                {preview(r) && <span className="truncate ps-3.5 text-xs text-muted-foreground">{preview(r)}</span>}
              </button>
            </li>
          ))}
        </ul>
      </section>
      <div className="min-w-0">{selected && <RunReport run={selected} />}</div>
    </div>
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

function RunNumbers({ routine }: { routine: RoutineItem }) {
  const { data: runs = [] } = useQuery(routineRunsQuery(routine.id))
  const failed = runs.filter((r) => r.status === 'failed').length
  const reported = runs.filter((r) => r.status === 'done').length
  const cost = runs.reduce((n, r) => n + (r.cost ?? 0), 0)
  const last = runs[0]
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
      <Stat
        label="Last run"
        value={last ? when(last.startedAt) : '—'}
        hint={last ? RUN_STATUS[last.status].label : 'Not yet'}
      />
      <Stat label="Runs" value={String(runs.length)} hint={`${reported} with something to report`} />
      <Stat
        label="Failed"
        value={String(failed)}
        tone={failed ? 'bad' : undefined}
        hint={failed ? 'Open one to see why' : 'None'}
      />
      <Stat label="AI cost" value={formatUsd(cost)} hint="All runs shown" />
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
