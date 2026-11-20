import type { TaskItem, TaskStatus } from '@omni/shared'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getRouteApi, Link, useNavigate } from '@tanstack/react-router'
import { format } from 'date-fns'
import { ArrowLeft, ArrowUpRight, ListChecks, Square } from 'lucide-react'
import { useEffect, useEffectEvent, useState } from 'react'
import { toast } from 'sonner'
import { AgentAvatar } from '@/components/agents/agent-avatar'
import { StatusPill } from '@/components/agents/status-pill'
import { AskCard, CardBody } from '@/components/ask-card'
import { Rich } from '@/components/rich-text'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useAgents } from '@/features/agents/use-agents'
import { Answers } from '@/features/assistant/approvals'
import { TOOL_LABEL } from '@/features/assistant/assistant-sheet'
import { SharedFile } from '@/features/assistant/files'
import { STEP_WORDS } from '@/features/assistant/jobs'
import { useListKeys } from '@/hooks/use-list-keys'
import {
  answerTask,
  markRoutineRunSeen,
  markRoutineUpdatesSeen,
  stopAssistantJob,
  stopRoutineRun,
  tasksQuery,
} from '@/lib/api'
import { shortAgo } from '@/lib/short-ago'
import { cn } from '@/lib/utils'

const route = getRouteApi('/_authenticated/tasks/')

/** The list's groups, in order: what waits on the owner first. */
const GROUPS: { status: TaskStatus[]; label: string }[] = [
  { status: ['needs'], label: 'Needs you' },
  { status: ['running'], label: 'Working' },
  { status: ['done', 'stopped'], label: 'Done' },
]

const took = (task: TaskItem) => {
  const ms = (task.endedAt ? Date.parse(task.endedAt) : Date.now()) - Date.parse(task.startedAt)
  const minutes = Math.round(ms / 60_000)
  return minutes < 1 ? 'under a minute' : `${minutes} min`
}

/**
 * What the shop's agents are doing: one list (needs you, working, done) beside the task that's open, like the inbox.
 * Background jobs from the teammate's chats and routine runs; specialists' tasks join when they run in the background.
 */
export function TasksPage() {
  const { task: openId, agent: agentFilter } = route.useSearch()
  const navigate = useNavigate({ from: '/tasks/' })
  const { data: tasks, isPending } = useQuery(tasksQuery)
  const { agents, nameOf } = useAgents()
  const shown = (tasks ?? []).filter((t) => !agentFilter || t.agentKey === agentFilter)
  const open = shown.find((t) => t.id === openId) ?? null
  // Agents with work here, for the filter: only those, so every chip shows something.
  const working = agents.filter((a) => tasks?.some((t) => t.agentKey === a.id))
  const queryClient = useQueryClient()
  const refresh = () => void queryClient.invalidateQueries({ queryKey: tasksQuery.queryKey })
  const { live, openedAt } = useTaskFeed()
  const liveOf = (t: TaskItem) => (t.toolCallId ? live[t.toolCallId] : undefined)
  // Opening a routine run's report counts as reading it.
  const pick = (id: string | undefined) => {
    void navigate({ search: (s) => ({ ...s, task: id }) })
    const task = shown.find((t) => t.id === id)
    if (task?.unread && task.runId) void markRoutineRunSeen(task.runId).then(refresh)
  }
  const unread = shown.some((t) => t.unread)
  // The rows in the order shown (needs you, working, done), for j / k.
  const order = GROUPS.flatMap((g) => shown.filter((t) => g.status.includes(t.status)).map((t) => t.id))
  useListKeys(order, open?.id, pick)

  return (
    <div className="flex min-h-0 flex-1 text-[13px]">
      <section
        aria-label="Tasks"
        className={cn(
          'flex w-full min-w-0 flex-col border-e bg-background md:w-[340px] md:shrink-0',
          open && 'max-md:hidden',
        )}
      >
        <header className="flex h-12 shrink-0 items-center gap-2 border-b px-4">
          <h1 className="flex-1 text-[15px] font-semibold tracking-[-0.01em] text-foreground">Tasks</h1>
          {unread && (
            <Button size="sm" variant="ghost" onClick={() => void markRoutineUpdatesSeen().then(refresh)}>
              Mark all read
            </Button>
          )}
          <Button asChild size="sm" variant="outline">
            <Link to="/assistant">New task</Link>
          </Button>
        </header>
        {working.length > 1 && (
          <div className="flex flex-wrap gap-1 px-3 pt-2.5" role="toolbar" aria-label="Filter by agent">
            <FilterChip
              on={!agentFilter}
              onClick={() => void navigate({ search: (s) => ({ ...s, agent: undefined }) })}
            >
              All
            </FilterChip>
            {working.map((a) => (
              <FilterChip
                key={a.id}
                on={agentFilter === a.id}
                onClick={() => void navigate({ search: (s) => ({ ...s, agent: a.id }) })}
              >
                <AgentAvatar agentKey={a.id} name={a.name} className="size-3.5 text-[8px]" />
                {a.name.replace(/ agent$/i, '')}
              </FilterChip>
            ))}
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto pb-3">
          {isPending ? (
            <div className="flex flex-col gap-3 p-4">
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-11 w-full" />
              ))}
            </div>
          ) : shown.length === 0 ? (
            <Empty />
          ) : (
            GROUPS.map((group) => {
              const rows = shown.filter((t) => group.status.includes(t.status))
              if (rows.length === 0) return null
              return (
                <div key={group.label} className="flex flex-col">
                  <h2 className="flex gap-1.5 px-4 pt-4 pb-1 text-xs font-medium text-muted-foreground">
                    {group.label}
                    <span className="text-faint-foreground tabular-nums">{rows.length}</span>
                  </h2>
                  {rows.map((t) => (
                    <TaskRow
                      key={t.id}
                      task={t}
                      live={liveOf(t)}
                      openedAt={openedAt}
                      agentName={nameOf(t.agentKey)}
                      selected={t.id === open?.id}
                      onOpen={() => pick(t.id)}
                    />
                  ))}
                </div>
              )
            })
          )}
        </div>
      </section>
      {open ? (
        <TaskDetail
          key={open.id}
          task={open}
          live={liveOf(open)?.steps ?? []}
          agentName={nameOf(open.agentKey)}
          onBack={() => pick(undefined)}
        />
      ) : (
        <div className="hidden flex-1 items-center justify-center bg-background md:flex">
          <p className="max-w-64 text-center text-muted-foreground">
            {shown.length ? 'Pick a task to see what the agent did.' : ''}
          </p>
        </div>
      )}
    </div>
  )
}

function FilterChip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        'flex h-6 items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground transition-colors hover:text-foreground',
        on && 'bg-accent font-medium text-foreground',
      )}
    >
      {children}
    </button>
  )
}

function TaskRow({
  task,
  live,
  openedAt,
  agentName,
  selected,
  onOpen,
}: {
  task: TaskItem
  live: Live | undefined
  openedAt: number
  agentName: string
  selected: boolean
  onOpen: () => void
}) {
  const running = task.status === 'running'
  return (
    <button
      type="button"
      data-row-id={task.id}
      onClick={onOpen}
      aria-current={selected || undefined}
      className={cn(
        'mx-1.5 grid grid-cols-[24px_1fr] gap-2.5 rounded-lg px-2.5 py-2 text-start transition-colors hover:bg-accent/60',
        selected && 'bg-accent hover:bg-accent',
      )}
    >
      <AgentAvatar agentKey={task.agentKey} name={agentName} working={running} className="mt-0.5" />
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="flex items-baseline gap-2">
          <span className="min-w-0 flex-1 truncate font-medium text-foreground">{task.title}</span>
          {task.unread && (
            <span className="size-1.5 shrink-0 self-center rounded-full bg-primary">
              <span className="sr-only">Unread</span>
            </span>
          )}
          <span className="shrink-0 text-[11px] text-faint-foreground tabular-nums">{shortAgo(task.startedAt)}</span>
        </span>
        <span
          className={cn(
            'truncate text-xs text-muted-foreground',
            task.status === 'needs' && 'font-medium text-warning-foreground',
            task.problem && 'text-destructive',
          )}
        >
          {running ? (
            <span className="shimmer [--shimmer-color:var(--foreground)]">
              {task.kind === 'routine' ? task.line || 'Working on it' : nowLine(task, live, openedAt)}
            </span>
          ) : (
            (task.line ?? (task.kind === 'routine' ? 'Routine run' : 'Background job'))
          )}
        </span>
      </span>
    </button>
  )
}

/** A running job's steps so far, and when it last did something. */
type Live = { steps: string[]; at: number }

/** Quiet this long, a running job shows how long it has been quiet. */
const QUIET_MS = 5 * 60_000

/**
 * The Tasks page's live feed (one stream for all of the teammate's tasks): each running job's steps as they happen,
 * by its hand-off, and a refresh of the list the moment any task starts, waits, ends or stops.
 */
function useTaskFeed() {
  const queryClient = useQueryClient()
  const [live, setLive] = useState<Record<string, Live>>({})
  // Steps from before the page opened aren't known, so quiet time counts from here at the earliest.
  const [openedAt] = useState(() => Date.now())
  const onStep = useEffectEvent((data: string) => {
    const step = JSON.parse(data) as { toolCallId: string; tool: string }
    setLive((all) => ({
      ...all,
      [step.toolCallId]: { steps: [...(all[step.toolCallId]?.steps ?? []), step.tool], at: Date.now() },
    }))
  })
  const onChange = useEffectEvent(() => void queryClient.invalidateQueries({ queryKey: tasksQuery.queryKey }))
  useEffect(() => {
    const events = new EventSource('/api/ai/tasks/stream')
    events.addEventListener('step', (e) => onStep((e as MessageEvent<string>).data))
    events.addEventListener('change', () => onChange())
    return () => events.close()
  }, [])
  return { live, openedAt }
}

/** A running task's line in the list: what it's doing now, or how long it has been quiet. */
function nowLine(task: TaskItem, live: Live | undefined, openedAt: number) {
  const last = live?.at ?? Math.max(Date.parse(task.startedAt), openedAt)
  const quiet = Date.now() - last
  // Only jobs say each step; a teammate's task may work for a while without a word.
  if (quiet > QUIET_MS && (live || task.kind === 'job')) return `Quiet for ${Math.round(quiet / 60_000)} min`
  const tool = live?.steps.at(-1)
  return tool ? stepWords(tool) : task.line || 'Working on it'
}

/** Reports open with their result line, so it isn't shown twice. */
const reportOpensWith = (task: TaskItem) => {
  const plain = (text: string) =>
    text
      .replace(/[*_#`]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase()
  return Boolean(task.report && task.line && plain(task.report).startsWith(plain(task.line)))
}

const stepWords = (tool: string) => TOOL_LABEL[tool] ?? STEP_WORDS[tool] ?? 'Worked on it'

function TaskDetail({
  task,
  live,
  agentName,
  onBack,
}: {
  task: TaskItem
  /** Its steps so far, while it runs. */
  live: string[]
  agentName: string
  onBack: () => void
}) {
  const queryClient = useQueryClient()
  const running = task.status === 'running'
  const routineAsks = task.status === 'needs' && task.kind === 'routine' && Boolean(task.report)
  const [stopping, setStopping] = useState(false)
  const stop = async () => {
    setStopping(true)
    try {
      if (task.jobId && task.chatId) await stopAssistantJob(task.chatId, task.jobId)
      else if (task.runId) await stopRoutineRun(task.runId)
    } finally {
      await queryClient.invalidateQueries({ queryKey: tasksQuery.queryKey })
      setStopping(false)
    }
  }
  const steps = Math.max(task.steps, live.length)
  return (
    <section aria-label={task.title} className="flex min-w-0 flex-1 flex-col bg-background">
      <header className="flex min-h-12 shrink-0 items-center gap-3 border-b px-4 py-2.5">
        <Button size="icon-sm" variant="ghost" className="-ms-1 md:hidden" onClick={onBack} aria-label="Back to tasks">
          <ArrowLeft className="rtl:rotate-180" />
        </Button>
        <AgentAvatar agentKey={task.agentKey} name={agentName} size="lg" working={running} />
        <div className="flex min-w-0 flex-1 flex-col">
          <h2 className="truncate text-[14.5px] font-semibold text-foreground">{task.title}</h2>
          <p className="truncate text-xs text-muted-foreground">
            {agentName} ·{' '}
            {task.kind === 'routine'
              ? 'from a routine'
              : task.kind === 'team'
                ? 'asked by you in a chat'
                : 'handed off in your chat'}{' '}
            · {format(new Date(task.startedAt), 'd MMM, h:mm a')}
          </p>
        </div>
        <StatusPill status={task.status} />
        {running && (task.jobId || task.runId) && (
          <Button size="sm" variant="outline" onClick={() => void stop()} disabled={stopping}>
            <Square />
            Stop
          </Button>
        )}
      </header>
      <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-b px-4 py-2 text-xs text-muted-foreground tabular-nums">
        <span>{running ? `${took(task)} so far` : took(task)}</span>
        {steps > 0 && <span>{steps === 1 ? '1 step' : `${steps} steps`}</span>}
        <Link
          to={task.from.href}
          className="ms-auto flex items-center gap-1 font-medium text-foreground hover:text-primary"
        >
          {task.kind === 'routine' ? 'Open routine' : 'Open chat'}
          <ArrowUpRight className="size-3.5" />
        </Link>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="flex max-w-2xl flex-col gap-4 px-5 py-5">
          {running && (
            <ol className="flex flex-col gap-1.5">
              {live.map((tool, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: steps arrive in order and never move
                <li key={i} className="flex items-center gap-2.5 text-muted-foreground">
                  <span className="size-1.5 rounded-full bg-success" />
                  {stepWords(tool)}
                </li>
              ))}
              <li className="flex items-center gap-2.5">
                <span className="size-1.5 animate-pulse rounded-full bg-primary motion-reduce:animate-none" />
                <span className="shimmer [--shimmer-color:var(--foreground)]">
                  {live.length ? 'Working on the next step' : 'Starting'}
                </span>
              </li>
            </ol>
          )}
          {task.status === 'needs' &&
            (task.approval && task.jobId ? (
              // A specialist's change, answered here: the task carries on (or hears what to change).
              <AskCard
                risk={task.approval.risk}
                undo={task.approval.undo}
                title={task.approval.title}
                from={task.from.label}
                state={task.approval.blocked ? { is: 'blocked', why: task.approval.blocked } : undefined}
                actions={
                  <Answers
                    onAnswer={({ approved, reason }) =>
                      void answerTask(task.jobId ?? '', { approved, reason })
                        .then(() => queryClient.invalidateQueries({ queryKey: tasksQuery.queryKey }))
                        .catch(() => toast.error('That change no longer waits. Refresh the page.'))
                    }
                  />
                }
              >
                <CardBody card={task.approval} />
              </AskCard>
            ) : (
              <div className="flex flex-col gap-2.5 rounded-xl border border-warning/40 bg-warning/10 p-3.5">
                {/* A routine's report says what's waiting and links where to act (the order, the chat). */}
                {routineAsks ? (
                  <div className="font-medium text-foreground">
                    <Rich text={task.report ?? ''} onLink={(href) => window.location.assign(href)} />
                  </div>
                ) : (
                  <>
                    <p className="font-medium text-foreground">{task.line ?? 'This needs your answer.'}</p>
                    <Button asChild size="sm" className="w-fit">
                      <Link to={task.from.href}>Answer it</Link>
                    </Button>
                  </>
                )}
              </div>
            ))}
          {!running && task.status !== 'needs' && task.line && !reportOpensWith(task) && (
            <p className={cn('text-[14px] font-medium text-foreground', task.problem && 'text-destructive')}>
              {task.line}
            </p>
          )}
          {task.report && task.report.trim() !== task.line && !routineAsks && (
            <div className="leading-relaxed text-foreground/90">
              <Rich text={task.report} onLink={(href) => window.location.assign(href)} />
            </div>
          )}
          {task.files.length > 0 && (
            <div className="flex flex-col gap-2">
              {task.files.map((f) => (
                <SharedFile key={f.url} file={f} />
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  )
}

function Empty() {
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-16 text-center">
      <ListChecks className="size-6 text-muted-foreground" />
      <p className="font-medium text-foreground">No tasks this week</p>
      <p className="max-w-60 text-muted-foreground">
        Ask the assistant for a long job, or set up a routine, and it shows here while it runs.
      </p>
      <div className="flex gap-2">
        <Button asChild size="sm" variant="outline">
          <Link to="/routines">Routines</Link>
        </Button>
        <Button asChild size="sm">
          <Link to="/assistant">Ask the assistant</Link>
        </Button>
      </div>
    </div>
  )
}
