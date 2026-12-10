import {
  describeTrigger,
  formatMoney,
  plainText,
  ROUTINE_CHANNEL_WORDS,
  ROUTINE_EVERY_HOURS,
  ROUTINE_MAX_TRIGGERS,
  ROUTINE_RUN_STUCK_MS,
  type RoutineItem,
  type RoutineRunItem,
  type RoutineRunStatus,
  type RoutineToolset,
  type RoutineTrigger,
  timedTriggerSchema,
} from '@harbor/shared'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { format, formatDistanceToNowStrict, isThisYear, isToday, isYesterday } from 'date-fns'
import { ChevronRight, History, Pencil, Play, Plus, Trash2, TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { AgentAvatar } from '@/components/agents/agent-avatar'
import { PageHeader } from '@/components/layout/page-header'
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
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { useAgents } from '@/features/agents/use-agents'
import { VersionHistory } from '@/features/changes/history'
import { FollowUps } from '@/features/goals'
import { GoalSheet } from '@/features/goals/goal-sheet'
import { useAbility } from '@/hooks/use-ability'
import {
  deleteRoutine,
  goalStatsQuery,
  routineHealthQuery,
  routineRunsQuery,
  routinesQuery,
  runRoutineNow,
  updateRoutine,
  workspaceQuery,
} from '@/lib/api'
import { cn } from '@/lib/utils'
import { Preview, RoutineForm, toForm } from './routine-form'
import { inOwnerWords } from './tool-words'
import { TriggerIcon } from './trigger-icon'

/** A run as the owner sees it: one still "running" long after it started died on the way, so it shows as stuck. */
export type ShownRunStatus = RoutineRunStatus | 'stuck'
export const shownStatus = (run: { status: RoutineRunStatus; startedAt: string }): ShownRunStatus =>
  run.status === 'running' && Date.now() - new Date(run.startedAt).getTime() > ROUTINE_RUN_STUCK_MS
    ? 'stuck'
    : run.status
/** A failed or stuck run, which should stand out. */
export const wentWrong = (status: ShownRunStatus) => status === 'failed' || status === 'stuck'

export const RUN_STATUS: Record<ShownRunStatus, { label: string; tone: 'ai' | 'success' | 'danger' | 'muted' }> = {
  running: { label: 'Running', tone: 'ai' },
  done: { label: 'Reported', tone: 'success' },
  quiet: { label: 'All calm', tone: 'muted' },
  failed: { label: 'Failed', tone: 'danger' },
  stuck: { label: 'Stuck', tone: 'danger' },
  skipped: { label: 'Skipped', tone: 'muted' },
}

// One quiet colour for runs that went fine; only a failure stands out.
export const RUN_DOT: Record<ShownRunStatus, string> = {
  running: 'bg-foreground/40 animate-pulse',
  done: 'bg-foreground/40',
  quiet: 'bg-foreground/20',
  failed: 'bg-destructive',
  stuck: 'bg-destructive',
  skipped: 'bg-foreground/15',
}

const SOURCE = { schedule: 'On schedule', event: 'On an event', manual: 'Run by hand' } as const
/** What a stuck run says, in the history and on its page. */
export const STUCK = 'It stopped before finishing. The next run starts as usual.'
const NOTIFY = { always: 'after every run', needed: 'when something needs you', never: 'never' } as const

const _ACTION_LABEL: Record<string, string> = {
  reminded: 'Reminded',
  assigned: 'Assigned',
  goal: 'Started a goal',
  suggested: 'Suggested',
}

export const when = (iso: string) => {
  const d = new Date(iso)
  if (isToday(d)) return `Today, ${format(d, 'HH:mm')}`
  if (isYesterday(d)) return `Yesterday, ${format(d, 'HH:mm')}`
  return format(d, isThisYear(d) ? 'd MMM, HH:mm' : 'd MMM yyyy, HH:mm')
}

/** The first line of a report as plain text, for the run list; a skip says who it was about and why. */
export const preview = (run: RoutineRunItem) =>
  plainText(
    run.status === 'skipped' && run.report && run.error ? `${run.report}: ${run.error}` : run.report || run.error || '',
  )
    .split('\n')
    .find((l) => l.trim())
    ?.replace(/^· /, '')
    .trim() ?? ''

/**
 * One routine on its own page: its properties, runbook, triggers and run history (each run opens on its own page).
 * One that messages customers shows who it's working on.
 */
export function RoutinePage({ routineId, view }: { routineId: string; view: 'activity' | 'setup' }) {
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
      void navigate({ to: '/routines/$routineId/runs/$runId', params: { routineId, runId: result.id } })
    },
    onError: (err) => toast.error(err.message),
  })
  const remove = useMutation({
    mutationFn: () => deleteRoutine(routineId),
    onSuccess: () => {
      toast.success('Deleted')
      void queryClient.invalidateQueries({ queryKey: ['routines'] })
      void navigate({ to: '/routines', search: { tab: 'routines' } })
    },
    onError: (err) => toast.error(err.message),
  })

  if (isPending) return <Skeleton className="m-7 h-96 rounded-[12px]" />
  if (!routine)
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 text-[13px] text-muted-foreground">
        This routine was deleted.
        <Button asChild variant="outline" size="sm">
          <Link to="/routines">Back to Routines</Link>
        </Button>
      </div>
    )

  const enabled = toggle.isPending ? Boolean(toggle.variables) : routine.enabled
  const zone = workspace?.timezone ?? 'UTC'
  const event = Boolean(routine.followUp) || routine.trigger.type === 'event'
  const agentKey = routine.followUp ? 'sales' : routine.agentKey
  const reports = routine.channels.map((c) => ROUTINE_CHANNEL_WORDS[c]).join(' and ')

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto text-[13px]">
      <PageHeader
        title={routine.name}
        // An event belongs to its agent; a timed job to Routines.
        back={
          event
            ? {
                to: '/agents/$agentId',
                params: { agentId: agentKey },
                search: { tab: 'wakes' },
                label: nameOf(agentKey),
              }
            : { to: '/routines', label: 'Routines' }
        }
      />
      <div className="flex w-full max-w-3xl flex-col gap-8 px-4 pt-4 pb-16 md:px-6 md:pt-5">
        <div className="flex flex-col gap-3">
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
          {enabled && !routine.pausedReason && <Health routineId={routine.id} />}
        </div>

        <Section title="Properties">
          <dl className="grid gap-x-8 gap-y-3 sm:grid-cols-2">
            <Property label={routine.builtIn ? 'Made by' : 'Agent'}>
              {routine.builtIn ? (
                'The app, so it costs no AI'
              ) : (
                <span className="flex items-center gap-2">
                  <AgentAvatar agentKey={agentKey} size="sm" />
                  {nameOf(agentKey)}
                </span>
              )}
            </Property>
            <Property label={routine.followUp ? 'Messages' : 'Tells you'}>
              {routine.followUp
                ? 'The customer, in their chat'
                : routine.notify === 'never'
                  ? 'Never, keeps a history'
                  : `In ${reports}, ${NOTIFY[routine.notify]}`}
            </Property>
            {!routine.followUp && !routine.builtIn && (
              <Property label="Can use">
                {routine.toolsets.length ? routine.toolsets.map((t) => TOOLSET_SHORT[t]).join(', ') : 'Nothing extra'}
              </Property>
            )}
            <Property label="Made">{when(routine.createdAt)}</Property>
          </dl>
        </Section>

        <Section
          title={routine.followUp ? 'Goal' : routine.builtIn ? 'What it sends' : 'Runbook'}
          hint={routine.followUp || routine.builtIn ? undefined : 'Read by the agent on every run'}
        >
          <div className="rounded-xl border px-4 py-3.5 text-pretty text-foreground">
            <Rich text={inOwnerWords(routine.instructions)} onLink={() => undefined} />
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
            <Skipped routineId={routine.id} />
          </Section>
        ) : (
          <Runs routine={routine} />
        )}

        {canEdit && (
          <VersionHistory
            wrap={(list) => <Section title="History">{list}</Section>}
            kind="routine"
            itemId={routine.id}
            canEdit={canEdit}
            refresh={[routinesQuery.queryKey]}
            format={(key, value) =>
              key === 'trigger'
                ? describeTrigger(value as RoutineTrigger)
                : key === 'agent_key' && typeof value === 'string'
                  ? nameOf(value)
                  : undefined
            }
          />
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
              Delete {event ? 'event' : 'routine'}
            </Button>
          </Section>
        )}
      </div>

      <Dialog open={editing} onOpenChange={setEditing}>
        <DialogContent
          aria-describedby={undefined}
          className="flex max-h-[90vh] flex-col gap-0 overflow-hidden p-0 text-[13px] sm:max-w-5xl"
        >
          <DialogHeader className="px-6 pt-6 pb-4">
            <DialogTitle className="text-[15px]">Edit {routine.name}</DialogTitle>
          </DialogHeader>
          {editing && <RoutineForm key={routine.id} routine={routine} inDialog onDone={() => setEditing(false)} />}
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

const TOOLSET_SHORT: Record<RoutineToolset, string> = {
  shop: 'shop data',
  team: 'team and chats',
  outreach: 'customer follow-ups',
  learning: 'learning from chats',
  files: 'files',
  posts: 'posts',
  restock: 'orders to suppliers',
  competitors: 'competitors’ catalogues',
  pricing: 'price ideas',
  trends: 'web research',
}

/** Run history, newest first and paged on the server; each run opens on its own page. */
function Runs({ routine }: { routine: RoutineItem }) {
  const { data, isPending, fetchNextPage, hasNextPage, isFetchingNextPage } = useInfiniteQuery({
    ...routineRunsQuery(routine.id),
    // A run in progress shows how it ends without a reload.
    refetchInterval: (q) => (q.state.data?.pages[0]?.some((r) => r.status === 'running') ? 5000 : false),
  })
  const runs = data?.pages.flat() ?? []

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
          {foldSkips(runs).map((item) =>
            'skips' in item ? (
              <SkipGroup key={item.skips[0]?.id} routineId={routine.id} skips={item.skips} />
            ) : (
              <li key={item.id}>
                <RunRow routineId={routine.id} run={item} />
              </li>
            ),
          )}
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

/**
 * One run in the history: its status, how it started, the first line of its report, and when. One that left
 * something for the owner says "Needs you" until it's opened.
 */
function RunRow({ routineId, run: r }: { routineId: string; run: RoutineRunItem }) {
  const status = shownStatus(r)
  const bad = wentWrong(status)
  const needs = !bad && r.outcome === 'needs_you' && !r.seen
  return (
    <Link
      to="/routines/$routineId/runs/$runId"
      params={{ routineId, runId: r.id }}
      className="flex w-full items-center gap-3 px-4 py-2.5 text-start transition-colors hover:bg-accent/60"
    >
      <span className={cn('size-1.5 shrink-0 rounded-full', needs ? 'bg-primary' : RUN_DOT[status])} />
      <span
        className={cn(
          'w-20 shrink-0 text-xs font-medium',
          bad ? 'text-destructive' : needs ? 'text-primary' : 'text-foreground',
        )}
      >
        {needs ? 'Needs you' : RUN_STATUS[status].label}
      </span>
      <span className="hidden w-24 shrink-0 text-xs text-muted-foreground sm:block">{SOURCE[r.source]}</span>
      <span className={cn('min-w-0 flex-1 truncate text-xs', bad ? 'text-destructive' : 'text-muted-foreground')}>
        {status === 'stuck' ? STUCK : preview(r)}
      </span>
      <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{when(r.startedAt)}</span>
    </Link>
  )
}

/** Skips in a row become one line, so a busy day of "nothing to do" doesn't push real runs off the page. */
function foldSkips(runs: RoutineRunItem[]) {
  const out: (RoutineRunItem | { skips: RoutineRunItem[] })[] = []
  for (const run of runs) {
    const last = out.at(-1)
    if (run.status === 'skipped' && last && 'skips' in last) last.skips.push(run)
    else if (run.status === 'skipped') out.push({ skips: [run] })
    else out.push(run)
  }
  // A single skip reads fine as a row of its own.
  return out.map((item) => ('skips' in item && item.skips.length === 1 ? (item.skips[0] as RoutineRunItem) : item))
}

/** "5 skipped · already reminded (3), paid by cash (2)", opening to the runs. */
function SkipGroup({ routineId, skips }: { routineId: string; skips: RoutineRunItem[] }) {
  const [open, setOpen] = useState(false)
  const counts = new Map<string, number>()
  for (const s of skips) counts.set(s.error ?? 'Skipped', (counts.get(s.error ?? 'Skipped') ?? 0) + 1)
  const why = [...counts].map(([reason, n]) => (counts.size > 1 ? `${reason} (${n})` : reason)).join(', ')
  return (
    <li>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-3 px-4 py-2.5 text-start transition-colors hover:bg-accent/60"
      >
        <span className={cn('size-1.5 shrink-0 rounded-full', RUN_DOT.skipped)} />
        <span className="w-20 shrink-0 text-xs font-medium text-foreground">{skips.length} skipped</span>
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{why}</span>
        <ChevronRight className={cn('size-3.5 text-muted-foreground transition-transform', open && 'rotate-90')} />
      </button>
      {open && (
        <ul className="divide-y border-t bg-muted/30">
          {skips.map((r) => (
            <li key={r.id}>
              <RunRow routineId={routineId} run={r} />
            </li>
          ))}
        </ul>
      )}
    </li>
  )
}

/**
 * Why it may be doing nothing: setup it still needs (a warning), or what it waits for and when that last happened.
 * Nothing shows for a scheduled routine with all it needs.
 */
function Health({ routineId }: { routineId: string }) {
  const { data } = useQuery(routineHealthQuery(routineId))
  if (!data) return null
  if (data.needs)
    return (
      <div className="flex gap-2 rounded-[10px] bg-warning/10 px-3 py-2.5 text-warning-foreground">
        <TriangleAlert className="mt-0.5 size-4 shrink-0" />
        <span className="text-pretty">{data.needs}</span>
      </div>
    )
  if (!data.waitingFor) return null
  const { event, lastAt } = data.waitingFor
  return (
    <p className="text-muted-foreground">
      Waiting for: {event.charAt(0).toLowerCase() + event.slice(1)} ·{' '}
      {lastAt ? `last ${formatDistanceToNowStrict(new Date(lastAt), { addSuffix: true })}` : 'hasn’t happened yet'}
    </p>
  )
}

/** A follow-up's skipped customers in the last 7 days, by why, folded. */
function Skipped({ routineId }: { routineId: string }) {
  const [open, setOpen] = useState(false)
  const { data } = useQuery(routineHealthQuery(routineId))
  if (!data?.skipped.total) return null
  return (
    <div className="flex flex-col gap-1.5">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-fit items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
      >
        {data.skipped.total} skipped in the last 7 days
        <ChevronRight className={cn('size-3.5 transition-transform', open && 'rotate-90')} />
      </button>
      {open && (
        <ul className="flex flex-col gap-1 text-xs text-muted-foreground">
          {data.skipped.reasons.map((r) => (
            <li key={r.reason} className="flex gap-2">
              <span className="w-6 text-end text-foreground tabular-nums">{r.count}</span>
              {r.reason}
            </li>
          ))}
        </ul>
      )}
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
      {stats?.paid ? (
        <Stat
          label="Paid after reminders"
          value={formatMoney(stats.paid, workspace?.currency ?? 'USD')}
          hint="Last 30 days"
        />
      ) : (
        <Stat
          label="Sold after messages"
          value={formatMoney(stats?.sold ?? 0, workspace?.currency ?? 'USD')}
          hint={`${stats?.soldOrders ?? 0} ${stats?.soldOrders === 1 ? 'order' : 'orders'} within a week, last 30 days`}
        />
      )}
    </div>
  )
}

/**
 * A routine's times, each firing on its own (as in Paperclip): add another, or remove one. The last one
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
